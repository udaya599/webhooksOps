
const Event = require("../models/Event");
const Delivery = require("../models/Delivery");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");
const ApiError = require("../utils/ApiError");

const eventTypePattern = /^[a-z0-9][a-z0-9_.-]*$/;
const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const MAX_MATCHING_ENDPOINTS_PER_EVENT = 100;
const DELIVERY_CREATION_BATCH_SIZE = 5;

function validateInput(body, idempotencyHeader) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.getPrototypeOf(body) !== Object.prototype ||
    Object.keys(body).some((key) => !["eventType", "payload"].includes(key)) ||
    typeof body.eventType !== "string" ||
    !Object.hasOwn(body, "payload")
  ) {
    throw new ApiError(400);
  }

  const eventType = body.eventType.trim().toLowerCase();
  const idempotencyKey =
    typeof idempotencyHeader === "string" ? idempotencyHeader.trim() : "";

  if (
    eventType.length < 1 ||
    eventType.length > 100 ||
    !eventTypePattern.test(eventType) ||
    idempotencyKey.length < 1 ||
    idempotencyKey.length > 200 ||
    !idempotencyKeyPattern.test(idempotencyKey)
  ) {
    throw new ApiError(400);
  }

  return {
    eventType,
    idempotencyKey,
    payload: body.payload,
  };
}

async function findExistingEvent(owner, idempotencyKey) {
  return Event.findOne({ owner, idempotencyKey }).select(
    "+deliveryEndpointIds +deliveryTargets +deliveryCreationComplete +deliverySnapshotState"
  );
}

async function upsertDelivery(eventId, target) {
  const { endpoint, configVersion } = target;
  const filter = { event: eventId, endpoint };
  const now = new Date();

  try {
    await Delivery.updateOne(
      filter,
      {
        $setOnInsert: {
          event: eventId,
          endpoint,
          endpointConfigVersion: configVersion,
          configurationSnapshotState: "captured",
          status: "pending",
          attemptCount: 0,
          nextAttemptAt: now,
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        upsert: true,
        runValidators: true,
        timestamps: false,
      }
    );
  } catch (error) {
    if (error?.code !== 11000) {
      throw error;
    }

    const existingDelivery = await Delivery.exists(filter);
    if (!existingDelivery) {
      throw error;
    }
  }
}

async function ensureDeliveries(event) {
  if (
    event.deliverySnapshotState !== "captured" ||
    !Array.isArray(event.deliveryTargets)
  ) {
    throw new ApiError(409);
  }

  for (
    let offset = 0;
    offset < event.deliveryTargets.length;
    offset += DELIVERY_CREATION_BATCH_SIZE
  ) {
    const batch = event.deliveryTargets.slice(
      offset,
      offset + DELIVERY_CREATION_BATCH_SIZE
    );

    const results = await Promise.allSettled(
      batch.map((target) => upsertDelivery(event._id, target))
    );

    const failedResult = results.find(
      (result) => result.status === "rejected"
    );

    if (failedResult) {
      throw failedResult.reason;
    }
  }

  if (!event.deliveryCreationComplete) {
    const result = await Event.updateOne(
      { _id: event._id, owner: event.owner },
      { $set: { deliveryCreationComplete: true } },
      { runValidators: true }
    );

    if (result.matchedCount !== 1) {
      throw new Error("Event delivery creation could not be completed");
    }

    event.deliveryCreationComplete = true;
  }

  return event.deliveryTargets.length;
}

function sameEvent(existingEvent, eventType, payloadHash) {
  return (
    existingEvent.eventType === eventType &&
    existingEvent.payloadHash === payloadHash
  );
}

function eventResult(event, deliveryCount) {
  return {
    id: event._id.toString(),
    eventType: event.eventType,
    deliveryCount,
  };
}

async function ingestEvent(owner, body, idempotencyHeader) {
  const input = validateInput(body, idempotencyHeader);

  const event = new Event({
    owner,
    eventType: input.eventType,
    payload: input.payload,
    idempotencyKey: input.idempotencyKey,
    deliveryTargets: [],
    deliverySnapshotState: "captured",
  });

  await event.validate();

  const endpoints = await WebhookEndpoint.find({
    owner,
    enabled: true,
    eventTypes: input.eventType,
  })
    .limit(MAX_MATCHING_ENDPOINTS_PER_EVENT + 1)
    .select("_id +activeConfigVersion");

  if (endpoints.length > MAX_MATCHING_ENDPOINTS_PER_EVENT) {
    throw new ApiError(400);
  }

  const deliveryTargets = endpoints.map((endpoint) => ({
    endpoint: endpoint._id,
    configVersion: endpoint.activeConfigVersion,
  }));

  if (deliveryTargets.some((target) => !target.configVersion)) {
    throw new Error("Webhook endpoint configuration version is unavailable");
  }

  if (deliveryTargets.length > 0) {
    const configVersions = await WebhookEndpointConfig.find({
      _id: { $in: deliveryTargets.map((target) => target.configVersion) },
    }).select("_id endpoint");

    const configEndpointIds = new Map(
      configVersions.map((configVersion) => [
        configVersion._id.toString(),
        configVersion.endpoint.toString(),
      ])
    );

    if (
      deliveryTargets.some(
        (target) =>
          configEndpointIds.get(target.configVersion.toString()) !==
          target.endpoint.toString()
      )
    ) {
      throw new Error("Webhook endpoint configuration version is unavailable");
    }
  }

  event.deliveryTargets = deliveryTargets;
  event.deliveryEndpointIds = endpoints.map((endpoint) => endpoint._id);

  await event.validate();

  let persistedEvent = event;
  let duplicate = false;

  try {
    await event.save();
  } catch (error) {
    if (error?.code !== 11000) {
      throw error;
    }

    const existingEvent = await findExistingEvent(
      owner,
      input.idempotencyKey
    );

    if (!existingEvent) {
      throw error;
    }

    if (!sameEvent(existingEvent, input.eventType, event.payloadHash)) {
      throw new ApiError(409);
    }

    if (
      !existingEvent.deliveryCreationComplete &&
      (existingEvent.deliverySnapshotState !== "captured" ||
        !Array.isArray(existingEvent.deliveryTargets))
    ) {
      throw new ApiError(409);
    }

    persistedEvent = existingEvent;
    duplicate = true;
  }

  const deliveryCount = persistedEvent.deliveryCreationComplete
    ? (persistedEvent.deliveryEndpointIds || []).length
    : await ensureDeliveries(persistedEvent);

  return {
    event: eventResult(persistedEvent, deliveryCount),
    duplicate,
  };
}

module.exports = {
  ingestEvent,
};
