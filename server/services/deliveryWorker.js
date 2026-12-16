
const crypto = require("node:crypto");
const os = require("node:os");
const mongoose = require("mongoose");

const Delivery = require("../models/Delivery");
const Event = require("../models/Event");
const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");
const { sendWebhook } = require("./deliveryService");

const POLL_INTERVAL_MS = 1000;
const LEASE_DURATION_MS = 120000;
const MAX_ATTEMPTS = 8;
const BASE_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;

const workerId = `worker-${process.pid}-${crypto.randomUUID()}`;

let timer = null;
let running = false;
let busy = false;
let currentTask = null;

function getRetryDelay(attemptCount) {
  return Math.min(
    BASE_RETRY_DELAY_MS * 2 ** Math.max(0, attemptCount - 1),
    MAX_RETRY_DELAY_MS
  );
}

function isRetryableStatus(statusCode) {
  return (
    statusCode === 408 ||
    statusCode === 425 ||
    statusCode === 429 ||
    statusCode >= 500
  );
}

function classifyError(error) {
  if (
    error?.code === "ETIMEDOUT" ||
    error?.code === "ESOCKETTIMEDOUT" ||
    /timed out/i.test(error?.message || "")
  ) {
    return "timeout";
  }

  if (/response exceeded size limit/i.test(error?.message || "")) {
    return "invalid_response";
  }

  if (
    error?.code ||
    /could not be resolved|network|socket|connection/i.test(
      error?.message || ""
    )
  ) {
    return "network_error";
  }

  return "worker_error";
}

async function recoverExhaustedLeases() {
  const now = new Date();

  await Delivery.updateMany(
    {
      status: "processing",
      leaseExpiresAt: { $lte: now },
      attemptCount: { $gte: MAX_ATTEMPTS },
      configurationSnapshotState: "captured",
    },
    {
      $set: {
        status: "dead_letter",
        errorCode: "worker_error",
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    }
  );
}

async function claimDelivery() {
  await recoverExhaustedLeases();

  const now = new Date();

  return Delivery.findOneAndUpdate(
    {
      configurationSnapshotState: "captured",
      endpointConfigVersion: { $type: "objectId" },
      $or: [
        {
          status: "pending",
          nextAttemptAt: { $lte: now },
        },
        {
          status: "processing",
          leaseExpiresAt: { $lte: now },
        },
      ],
    },
    {
      $set: {
        status: "processing",
        leaseOwner: workerId,
        leaseExpiresAt: new Date(
          now.getTime() + LEASE_DURATION_MS
        ),
      },
      $inc: {
        attemptCount: 1,
      },
    },
    {
      returnDocument: "after",
      sort: {
        nextAttemptAt: 1,
        createdAt: 1,
      },
    }
  );
}

async function updateOwnedDelivery(delivery, update) {
  return Delivery.findOneAndUpdate(
    {
      _id: delivery._id,
      status: "processing",
      leaseOwner: workerId,
    },
    {
      $set: {
        ...update,
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    },
    { returnDocument: "after" }
  );
}

async function finishFailure(delivery, errorCode, responseStatus = null) {
  const retryable =
    errorCode !== "http_error" ||
    isRetryableStatus(responseStatus);

  if (!retryable) {
    await updateOwnedDelivery(delivery, {
      status: "failed",
      errorCode,
      responseStatus,
    });
    return;
  }

  if (delivery.attemptCount >= MAX_ATTEMPTS) {
    await updateOwnedDelivery(delivery, {
      status: "dead_letter",
      errorCode,
      responseStatus,
    });
    return;
  }

  await updateOwnedDelivery(delivery, {
    status: "pending",
    errorCode,
    responseStatus,
    nextAttemptAt: new Date(
      Date.now() + getRetryDelay(delivery.attemptCount)
    ),
  });
}

async function processOneDelivery() {
  if (mongoose.connection.readyState !== 1) {
    return false;
  }

  const delivery = await claimDelivery();

  if (!delivery) {
    return false;
  }

  try {
    const [event, config] = await Promise.all([
      Event.findById(delivery.event),
      WebhookEndpointConfig.findById(
        delivery.endpointConfigVersion
      ).select("+signingSecretEncrypted"),
    ]);

    if (!event || !config) {
      await finishFailure(delivery, "worker_error");
      return true;
    }

    if (
      !config.enabled ||
      config.endpoint.toString() !== delivery.endpoint.toString()
    ) {
      await finishFailure(delivery, "worker_error");
      return true;
    }

    const secret = config.getSigningSecret();

    const result = await sendWebhook({
      url: config.url,
      secret,
      payload: {
        id: event._id.toString(),
        eventType: event.eventType,
        payload: event.payload,
        createdAt: event.createdAt,
      },
      timeoutMs: config.requestTimeoutMs,
    });

    if (
      Number.isInteger(result.statusCode) &&
      result.statusCode >= 200 &&
      result.statusCode < 300
    ) {
      await updateOwnedDelivery(delivery, {
        status: "delivered",
        responseStatus: result.statusCode,
        errorCode: null,
      });
    } else if (Number.isInteger(result.statusCode)) {
      await finishFailure(
        delivery,
        "http_error",
        result.statusCode
      );
    } else {
      await finishFailure(delivery, "invalid_response");
    }
  } catch (error) {
    const errorCode = classifyError(error);

    await finishFailure(delivery, errorCode);
  }

  return true;
}

async function poll() {
  if (!running || busy) {
    return;
  }

  busy = true;

  currentTask = processOneDelivery()
    .catch((error) => {
      console.error("Delivery worker error:", error.message);
    })
    .finally(() => {
      busy = false;
      currentTask = null;
    });

  await currentTask;
}

function startDeliveryWorker() {
  if (running) {
    return;
  }

  if (mongoose.connection.readyState !== 1) {
    throw new Error(
      "Cannot start delivery worker without a database connection"
    );
  }

  running = true;

  console.log(
    `Delivery worker started on ${os.hostname()}`
  );

  poll();
  timer = setInterval(poll, POLL_INTERVAL_MS);
}

async function stopDeliveryWorker() {
  running = false;

  if (timer) {
    clearInterval(timer);
    timer = null;
  }

  const task = currentTask;

  if (task) {
    await task;
  }

  console.log("Delivery worker stopped");
}

module.exports = {
  startDeliveryWorker,
  stopDeliveryWorker,
  processOneDelivery,
  getRetryDelay,
  isRetryableStatus,
  recoverExhaustedLeases,
};
