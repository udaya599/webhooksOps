
const assert = require("node:assert/strict");
const { test } = require("node:test");

const User = require("../models/User");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const Event = require("../models/Event");
const Delivery = require("../models/Delivery");

const {
  verifyRequiredIndexes,
} = require("../config/requiredIndexes");

const validIndexes = [
  {
    collectionName: User.collection.collectionName,
    name: "uniq_users_email",
    key: { email: 1 },
    unique: true,
  },
  {
    collectionName: WebhookEndpoint.collection.collectionName,
    name: "uniq_endpoint_owner_quota_slot",
    key: { owner: 1, quotaSlot: 1 },
    unique: true,
    partialFilterExpression: { quotaSlot: { $exists: true } },
  },
  {
    collectionName: Event.collection.collectionName,
    name: "uniq_events_owner_idempotency",
    key: { owner: 1, idempotencyKey: 1 },
    unique: true,
  },
  {
    collectionName: Delivery.collection.collectionName,
    name: "uniq_deliveries_event_endpoint",
    key: { event: 1, endpoint: 1 },
    unique: true,
  },
];

function createMockDatabase(indexes = validIndexes) {
  return {
    collection(collectionName) {
      return {
        listIndexes() {
          return {
            async toArray() {
              return indexes.filter(
                (index) => index.collectionName === collectionName
              );
            },
          };
        },
      };
    },
  };
}

test("required index verification accepts all valid indexes", async () => {
  const db = createMockDatabase();

  await assert.doesNotReject(() => verifyRequiredIndexes(db));
});

test("required index verification rejects a missing index", async () => {
  const indexes = validIndexes.filter(
    (index) => index.name !== "uniq_users_email"
  );

  await assert.rejects(
    () => verifyRequiredIndexes(createMockDatabase(indexes)),
    /Required database index is missing or incorrect: uniq_users_email/
  );
});

test("required index verification rejects a non-unique index", async () => {
  const indexes = validIndexes.map((index) =>
    index.name === "uniq_users_email"
      ? { ...index, unique: false }
      : index
  );

  await assert.rejects(
    () => verifyRequiredIndexes(createMockDatabase(indexes)),
    /Required database index is missing or incorrect: uniq_users_email/
  );
});

test("required index verification rejects an incorrect key definition", async () => {
  const indexes = validIndexes.map((index) =>
    index.name === "uniq_events_owner_idempotency"
      ? { ...index, key: { owner: 1, eventType: 1 } }
      : index
  );

  await assert.rejects(
    () => verifyRequiredIndexes(createMockDatabase(indexes)),
    /Required database index is missing or incorrect: uniq_events_owner_idempotency/
  );
});

test("required index verification rejects an incorrect partial filter", async () => {
  const indexes = validIndexes.map((index) =>
    index.name === "uniq_endpoint_owner_quota_slot"
      ? {
          ...index,
          partialFilterExpression: { quotaSlot: { $gt: 0 } },
        }
      : index
  );

  await assert.rejects(
    () => verifyRequiredIndexes(createMockDatabase(indexes)),
    /Required database index is missing or incorrect: uniq_endpoint_owner_quota_slot/
  );
});

test("required index verification rejects a disconnected database", async () => {
  await assert.rejects(
    () => verifyRequiredIndexes(null),
    /Database is not connected/
  );
});
