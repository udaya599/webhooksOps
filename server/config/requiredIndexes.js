
const mongoose = require("mongoose");

const User = require("../models/User");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const Event = require("../models/Event");
const Delivery = require("../models/Delivery");

const requiredIndexes = [
  {
    model: User,
    name: "uniq_users_email",
    key: { email: 1 },
  },
  {
    model: WebhookEndpoint,
    name: "uniq_endpoint_owner_quota_slot",
    key: { owner: 1, quotaSlot: 1 },
    partialFilterExpression: { quotaSlot: { $exists: true } },
  },
  {
    model: Event,
    name: "uniq_events_owner_idempotency",
    key: { owner: 1, idempotencyKey: 1 },
  },
  {
    model: Delivery,
    name: "uniq_deliveries_event_endpoint",
    key: { event: 1, endpoint: 1 },
  },
];

function normalizeDefinition(value) {
  if (Array.isArray(value)) {
    return value.map(normalizeDefinition);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalizeDefinition(value[key])])
    );
  }

  return value;
}

function sameDefinition(actual, expected) {
  return (
    JSON.stringify(normalizeDefinition(actual)) ===
    JSON.stringify(normalizeDefinition(expected))
  );
}

async function verifyRequiredIndexes(db = mongoose.connection.db) {
  if (!db) {
    throw new Error("Database is not connected");
  }

  for (const required of requiredIndexes) {
    const collectionName = required.model.collection.collectionName;

    const indexes = await db
      .collection(collectionName)
      .listIndexes()
      .toArray();

    const actual = indexes.find(
      (index) => index.name === required.name
    );

    const valid =
      actual &&
      actual.unique === true &&
      sameDefinition(actual.key, required.key) &&
      (required.partialFilterExpression === undefined ||
        sameDefinition(
          actual.partialFilterExpression,
          required.partialFilterExpression
        ));

    if (!valid) {
      throw new Error(
        `Required database index is missing or incorrect: ${required.name}`
      );
    }
  }
}

module.exports = { verifyRequiredIndexes };
