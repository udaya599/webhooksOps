const assert = require("node:assert/strict");
const { test } = require("node:test");
const mongoose = require("mongoose");
const {
  backfillEndpointConfigurations,
} = require("../migrations/backfillEndpointConfigurations");
const {
  backfillEndpointQuotaSlots,
} = require("../migrations/backfillEndpointQuotaSlots");

test("legacy migration versions endpoints and marks old work without changing statuses", async () => {
  const endpointId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const encryptedSecret = "v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA:AA";
  const endpoint = {
    _id: endpointId,
    owner: ownerId,
    url: "https://hooks.example.com/events",
    enabled: true,
    eventTypes: ["order.created"],
    requestTimeoutMs: 10000,
    signingSecretEncrypted: encryptedSecret,
  };
  const configVersions = [];
  const deliveryUpdates = [];
  const eventUpdates = [];

  const result = await backfillEndpointConfigurations({
    WebhookEndpoint: {
      find: (filter) => ({
        select: async (projection) => {
          assert.deepEqual(filter, {
            activeConfigVersion: { $exists: false },
          });
          assert.equal(projection, "+signingSecretEncrypted");
          return endpoint.activeConfigVersion ? [] : [endpoint];
        },
      }),
      updateOne: async (filter, update) => {
        assert.equal(String(filter._id), String(endpointId));
        assert.deepEqual(filter.activeConfigVersion, { $exists: false });
        endpoint.activeConfigVersion = update.$set.activeConfigVersion;
        return { matchedCount: 1 };
      },
    },
    WebhookEndpointConfig: {
      create: async (config) => {
        configVersions.push(config);
        return { _id: new mongoose.Types.ObjectId(), ...config };
      },
      deleteOne: async () => ({ deletedCount: 1 }),
    },
    Delivery: {
      updateMany: async (filter, update) => {
        deliveryUpdates.push({ filter, update });
        return { modifiedCount: 3 };
      },
    },
    Event: {
      updateMany: async (filter, update) => {
        eventUpdates.push({ filter, update });
        return { modifiedCount: 2 };
      },
    },
  });

  assert.equal(result.endpointVersionsCreated, 1);
  assert.equal(result.legacyDeliveriesMarked, 3);
  assert.equal(result.legacyIncompleteEventsMarked, 2);
  assert.equal(configVersions.length, 1);
  assert.equal(configVersions[0].signingSecretEncrypted, encryptedSecret);
  assert.equal(configVersions[0].url, endpoint.url);
  assert.deepEqual(deliveryUpdates[0].filter, { endpointConfigVersion: null });
  assert.equal(
    Object.hasOwn(deliveryUpdates[0].update.$set, "endpointConfigVersion"),
    false
  );
  assert.equal(deliveryUpdates[0].update.$set.configurationSnapshotState, "legacy_unverified");
  assert.equal(
    Object.hasOwn(deliveryUpdates[0].update.$set, "status"),
    false
  );
  assert.equal(eventUpdates[0].update.$set.deliverySnapshotState, "legacy_unverified");
  assert.equal(endpoint.activeConfigVersion != null, true);
});

function createQuotaMigrationModel(initialEndpoints) {
  const endpoints = initialEndpoints.map((endpoint) => ({ ...endpoint }));
  let indexCreations = 0;
  let updates = 0;
  let createdIndex;

  return {
    endpoints,
    get createdIndex() {
      return createdIndex;
    },
    get indexCreations() {
      return indexCreations;
    },
    get updates() {
      return updates;
    },
    aggregate: async () => {
      const counts = new Map();
      for (const endpoint of endpoints) {
        const key = String(endpoint.owner);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      return [...counts.entries()]
        .filter(([, count]) => count > 100)
        .map(([owner, count]) => ({ _id: owner, count }));
    },
    distinct: async () => [...new Set(endpoints.map(({ owner }) => owner))],
    find: (filter) => ({
      select: () => ({
        sort: () => ({
          lean: async () =>
            endpoints
              .filter(
                (endpoint) =>
                  String(endpoint.owner) === String(filter.owner)
              )
              .sort((left, right) =>
                String(left._id).localeCompare(String(right._id))
              )
              .map((endpoint) => ({ ...endpoint })),
        }),
      }),
    }),
    updateOne: async (filter, update) => {
      const endpoint = endpoints.find(
        (candidate) =>
          String(candidate._id) === String(filter._id) &&
          String(candidate.owner) === String(filter.owner)
      );
      if (!endpoint) return { matchedCount: 0 };
      if (
        filter.quotaSlot?.$exists === false &&
        Object.hasOwn(endpoint, "quotaSlot")
      ) {
        return { matchedCount: 0 };
      }
      if (
        Object.hasOwn(filter, "quotaSlot") &&
        typeof filter.quotaSlot !== "object" &&
        endpoint.quotaSlot !== filter.quotaSlot
      ) {
        return { matchedCount: 0 };
      }
      endpoint.quotaSlot = update.$set.quotaSlot;
      updates += 1;
      return { matchedCount: 1 };
    },
    collection: {
      createIndex: async (keys, options) => {
        indexCreations += 1;
        createdIndex = { keys, options };
      },
    },
  };
}

test("quota migration assigns per-owner slots and is safe to rerun", async () => {
  const model = createQuotaMigrationModel([
    { _id: "a1", owner: "owner-a" },
    { _id: "a2", owner: "owner-a" },
    { _id: "b1", owner: "owner-b", quotaSlot: 7 },
    { _id: "b2", owner: "owner-b" },
  ]);
  const firstResult = await backfillEndpointQuotaSlots({
    WebhookEndpoint: model,
  });

  assert.deepEqual(firstResult, {
    quotaSlotsAssigned: 3,
    quotaSlotsReassigned: 0,
  });
  assert.deepEqual(model.createdIndex, {
    keys: { owner: 1, quotaSlot: 1 },
    options: {
      unique: true,
      name: "uniq_endpoint_owner_quota_slot",
      partialFilterExpression: { quotaSlot: { $exists: true } },
    },
  });
  assert.deepEqual(
    model.endpoints.map(({ owner, quotaSlot }) => [owner, quotaSlot]),
    [
      ["owner-a", 0],
      ["owner-a", 1],
      ["owner-b", 7],
      ["owner-b", 0],
    ]
  );
  const updatesAfterFirstRun = model.updates;

  const secondResult = await backfillEndpointQuotaSlots({
    WebhookEndpoint: model,
  });
  assert.deepEqual(secondResult, {
    quotaSlotsAssigned: 0,
    quotaSlotsReassigned: 0,
  });
  assert.equal(model.updates, updatesAfterFirstRun);
  assert.equal(model.indexCreations, 2);
});

test("quota migration fails before writes when an owner has more than 100 endpoints", async () => {
  const model = createQuotaMigrationModel(
    Array.from({ length: 101 }, (_, index) => ({
      _id: `endpoint-${index}`,
      owner: "over-limit-owner",
    }))
  );

  await assert.rejects(
    backfillEndpointQuotaSlots({ WebhookEndpoint: model }),
    (error) =>
      error.message.includes("over-limit-owner") &&
      error.message.includes("101")
  );
  assert.equal(model.updates, 0);
  assert.equal(model.indexCreations, 0);
  assert.ok(model.endpoints.every((endpoint) => !Object.hasOwn(endpoint, "quotaSlot")));
});

test("quota migration preserves the first sorted endpoint slot and reassigns duplicates", async () => {
  const model = createQuotaMigrationModel([
    { _id: "a1", owner: "owner-a", quotaSlot: 7 },
    { _id: "a2", owner: "owner-a", quotaSlot: 7 },
  ]);

  const result = await backfillEndpointQuotaSlots({
    WebhookEndpoint: model,
  });

  assert.deepEqual(result, {
    quotaSlotsAssigned: 0,
    quotaSlotsReassigned: 1,
  });
  assert.deepEqual(
    model.endpoints.map(({ _id, quotaSlot }) => [_id, quotaSlot]),
    [
      ["a1", 7],
      ["a2", 0],
    ]
  );
});

test("quota migration does not create its index after an endpoint changes during assignment", async () => {
  const model = createQuotaMigrationModel([
    { _id: "a1", owner: "owner-a" },
  ]);
  model.updateOne = async () => ({ matchedCount: 0 });

  await assert.rejects(
    backfillEndpointQuotaSlots({ WebhookEndpoint: model }),
    { message: "An endpoint changed during quota migration; rerun it" }
  );
  assert.equal(model.indexCreations, 0);
});
test("configuration migration rejects endpoints without encrypted secrets", async () => {
  const endpoint = {
    _id: new mongoose.Types.ObjectId(),
    owner: new mongoose.Types.ObjectId(),
    signingSecretEncrypted: null,
  };

  await assert.rejects(
    backfillEndpointConfigurations({
      WebhookEndpoint: {
        find: () => ({
          select: async () => [endpoint],
        }),
      },
      WebhookEndpointConfig: {
        create: async () => {
          throw new Error("Should not create a configuration");
        },
      },
      Delivery: { updateMany: async () => ({ modifiedCount: 0 }) },
      Event: { updateMany: async () => ({ modifiedCount: 0 }) },
    }),
    { message: "An endpoint is missing its encrypted signing secret" }
  );
});

test("configuration migration deletes a new version when endpoint update fails", async () => {
  const endpointId = new mongoose.Types.ObjectId();
  const configId = new mongoose.Types.ObjectId();
  let deletedId;

  await backfillEndpointConfigurations({
    WebhookEndpoint: {
      find: () => ({
        select: async () => [{
          _id: endpointId,
          owner: new mongoose.Types.ObjectId(),
          url: "https://hooks.example.com/events",
          enabled: true,
          eventTypes: ["order.created"],
          requestTimeoutMs: 10000,
          signingSecretEncrypted: "encrypted-secret",
        }],
      }),
      updateOne: async () => ({ matchedCount: 0 }),
    },
    WebhookEndpointConfig: {
      create: async () => ({ _id: configId }),
      deleteOne: async (filter) => {
        deletedId = filter._id;
        return { deletedCount: 1 };
      },
    },
    Delivery: { updateMany: async () => ({ modifiedCount: 0 }) },
    Event: { updateMany: async () => ({ modifiedCount: 0 }) },
  });

  assert.equal(String(deletedId), String(configId));
});

test("configuration migration does not overwrite an existing active version", async () => {
  let findCalled = false;

  const result = await backfillEndpointConfigurations({
    WebhookEndpoint: {
      find: () => ({
        select: async () => {
          findCalled = true;
          return [];
        },
      }),
    },
    WebhookEndpointConfig: {
      create: async () => {
        assert.fail("Should not create another configuration");
      },
    },
    Delivery: { updateMany: async () => ({ modifiedCount: 0 }) },
    Event: { updateMany: async () => ({ modifiedCount: 0 }) },
  });

  assert.equal(findCalled, true);
  assert.equal(result.endpointVersionsCreated, 0);
});
