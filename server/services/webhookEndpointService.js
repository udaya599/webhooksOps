const mongoose = require("mongoose");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");
const ApiError = require("../utils/ApiError");

const endpointFields = [
  "url",
  "eventTypes",
  "requestTimeoutMs",
  "signingSecret",
];
const eventTypePattern = /^[a-z0-9][a-z0-9_.-]*$/;
const MAX_ENDPOINTS_PER_OWNER = 100;

async function getOccupiedQuotaSlots(userId) {
  const endpoints = await WebhookEndpoint.find({ owner: userId })
    .select("quotaSlot")
    .lean();
  const occupiedSlots = new Set();

  for (const endpoint of endpoints) {
    if (
      !Number.isInteger(endpoint.quotaSlot) ||
      endpoint.quotaSlot < 0 ||
      endpoint.quotaSlot >= MAX_ENDPOINTS_PER_OWNER ||
      occupiedSlots.has(endpoint.quotaSlot)
    ) {
      throw new ApiError(409);
    }
    occupiedSlots.add(endpoint.quotaSlot);
  }

  return occupiedSlots;
}

function isQuotaSlotDuplicate(error) {
  if (error?.code !== 11000) return false;

  const keyPattern = error.keyPattern || {};
  return (
    (Object.keys(keyPattern).length === 2 &&
      keyPattern.owner === 1 &&
      keyPattern.quotaSlot === 1) ||
    error.message?.includes("uniq_endpoint_owner_quota_slot")
  );
}

function logConfigCleanupFailure() {
  try {
    console.error("Failed to clean up unused endpoint configuration version");
  } catch {
    // Keep cleanup and logging failures from replacing the endpoint-save error.
  }
}

async function removeUnusedConfigVersion(configVersion) {
  try {
    const result = await WebhookEndpointConfig.deleteOne({
      _id: configVersion._id,
    });
    if (result.deletedCount !== 1) {
      logConfigCleanupFailure();
    }
  } catch {
    logConfigCleanupFailure();
  }
}

function validateEndpointInput(body, { partial = false } = {}) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.getPrototypeOf(body) !== Object.prototype ||
    Object.keys(body).some((key) => !endpointFields.includes(key)) ||
    (partial && Object.keys(body).length === 0)
  ) {
    throw new ApiError(400);
  }

  const input = {};

  if (Object.hasOwn(body, "url")) {
    if (typeof body.url !== "string" || body.url.trim().length > 2048) {
      throw new ApiError(400);
    }

    try {
      const url = new URL(body.url.trim());
      if (
        !["http:", "https:"].includes(url.protocol) ||
        !url.hostname ||
        url.username ||
        url.password
      ) {
        throw new ApiError(400);
      }
      input.url = url.href;
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      throw new ApiError(400);
    }
  } else if (!partial) {
    throw new ApiError(400);
  }

  if (Object.hasOwn(body, "eventTypes")) {
    if (!Array.isArray(body.eventTypes) || body.eventTypes.length > 100) {
      throw new ApiError(400);
    }

    const eventTypes = body.eventTypes.map((eventType) => {
      if (typeof eventType !== "string") {
        throw new ApiError(400);
      }

      const normalized = eventType.trim().toLowerCase();
      if (
        normalized.length < 1 ||
        normalized.length > 100 ||
        !eventTypePattern.test(normalized)
      ) {
        throw new ApiError(400);
      }
      return normalized;
    });

    if (new Set(eventTypes).size !== eventTypes.length) {
      throw new ApiError(400);
    }
    input.eventTypes = eventTypes;
  }

  if (Object.hasOwn(body, "requestTimeoutMs")) {
    if (
      !Number.isInteger(body.requestTimeoutMs) ||
      body.requestTimeoutMs < 1000 ||
      body.requestTimeoutMs > 30000
    ) {
      throw new ApiError(400);
    }
    input.requestTimeoutMs = body.requestTimeoutMs;
  }

  if (Object.hasOwn(body, "signingSecret")) {
    if (
      typeof body.signingSecret !== "string" ||
      Buffer.byteLength(body.signingSecret, "utf8") < 32 ||
      Buffer.byteLength(body.signingSecret, "utf8") > 4096
    ) {
      throw new ApiError(400);
    }
    input.signingSecret = body.signingSecret;
  } else if (!partial) {
    throw new ApiError(400);
  }

  return input;
}

function validateEmptyBody(body) {
  if (
    body !== undefined &&
    (!body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.getPrototypeOf(body) !== Object.prototype ||
      Object.keys(body).length > 0)
  ) {
    throw new ApiError(400);
  }
}

function validateId(id) {
  if (
    typeof id !== "string" ||
    !/^[a-f\d]{24}$/i.test(id) ||
    !mongoose.Types.ObjectId.isValid(id)
  ) {
    throw new ApiError(404);
  }
}

async function findOwnedEndpoint(
  userId,
  endpointId,
  { includeConfiguration = false } = {}
) {
  validateId(endpointId);
  let query = WebhookEndpoint.findOne({
    _id: endpointId,
    owner: userId,
  });
  if (includeConfiguration) {
    query = query.select("+signingSecretEncrypted +activeConfigVersion");
  }
  const endpoint = await query;

  if (!endpoint) {
    throw new ApiError(404);
  }
  return endpoint;
}

async function createEndpoint(userId, body) {
  const input = validateEndpointInput(body);
  const endpoint = new WebhookEndpoint({
    owner: userId,
    url: input.url,
    eventTypes: input.eventTypes || [],
    requestTimeoutMs: input.requestTimeoutMs,
  });
  endpoint.setSigningSecret(input.signingSecret);
  const occupiedSlots = await getOccupiedQuotaSlots(userId);
  let configVersion;

  for (let quotaSlot = 0; quotaSlot < MAX_ENDPOINTS_PER_OWNER; quotaSlot += 1) {
    if (occupiedSlots.has(quotaSlot)) continue;

    endpoint.quotaSlot = quotaSlot;
    if (!configVersion) {
      configVersion = await createEndpointConfigVersion(endpoint);
      endpoint.activeConfigVersion = configVersion._id;
    }

    try {
      await endpoint.save();
      return endpoint;
    } catch (error) {
      if (!isQuotaSlotDuplicate(error)) {
        await removeUnusedConfigVersion(configVersion);
        throw error;
      }
      occupiedSlots.add(quotaSlot);
    }
  }

  if (configVersion) {
    await removeUnusedConfigVersion(configVersion);
  }
  throw new ApiError(409);
}

async function createEndpointConfigVersion(endpoint) {
  const configVersion = new WebhookEndpointConfig({
    endpoint: endpoint._id,
    owner: endpoint.owner,
    url: endpoint.url,
    enabled: endpoint.enabled,
    eventTypes: endpoint.eventTypes,
    requestTimeoutMs: endpoint.requestTimeoutMs,
    signingSecretEncrypted: endpoint.signingSecretEncrypted,
  });
  await configVersion.save();
  return configVersion;
}

async function listEndpoints(userId) {
  return WebhookEndpoint.find({ owner: userId });
}

async function getEndpoint(userId, endpointId) {
  return findOwnedEndpoint(userId, endpointId);
}

async function updateEndpoint(userId, endpointId, body) {
  const input = validateEndpointInput(body, { partial: true });
  const endpoint = await findOwnedEndpoint(userId, endpointId, {
    includeConfiguration: true,
  });

  if (Object.hasOwn(input, "url")) endpoint.url = input.url;
  if (Object.hasOwn(input, "eventTypes")) {
    endpoint.eventTypes = input.eventTypes;
  }
  if (Object.hasOwn(input, "requestTimeoutMs")) {
    endpoint.requestTimeoutMs = input.requestTimeoutMs;
  }
  if (Object.hasOwn(input, "signingSecret")) {
    endpoint.setSigningSecret(input.signingSecret);
  }

  const configVersion = await createEndpointConfigVersion(endpoint);
  endpoint.activeConfigVersion = configVersion._id;
  await endpoint.save();
  return endpoint;
}

async function setEndpointEnabled(userId, endpointId, enabled) {
  const endpoint = await findOwnedEndpoint(userId, endpointId, {
    includeConfiguration: true,
  });
  endpoint.enabled = enabled;
  const configVersion = await createEndpointConfigVersion(endpoint);
  endpoint.activeConfigVersion = configVersion._id;
  await endpoint.save();
  return endpoint;
}

async function deleteEndpoint(userId, endpointId) {
  validateId(endpointId);
  const result = await WebhookEndpoint.deleteOne({
    _id: endpointId,
    owner: userId,
  });

  if (result.deletedCount !== 1) {
    throw new ApiError(404);
  }
}

module.exports = {
  createEndpoint,
  deleteEndpoint,
  getEndpoint,
  listEndpoints,
  setEndpointEnabled,
  updateEndpoint,
  validateEmptyBody,
};
