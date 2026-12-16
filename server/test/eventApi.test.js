
const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const mongoose = require("mongoose");

const Event = require("../models/Event");
const Delivery = require("../models/Delivery");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");

const {
  TEST_USER_ID,
  createToken,
  request,
  startServer,
  stopServer,
} = require("../helpers/apiTestUtils");

let server;
let baseUrl;

const token = createToken();
const idempotencyKey = "event-request-01";

const requestBody = {
  eventType: " Order.Created ",
  payload: { orderId: "order-123", email: "private@example.com" },
};

before(async () => {
  ({ server, baseUrl } = await startServer());
});

after(async () => {
  await stopServer(server);
});

function duplicateKeyError() {
  return Object.assign(new Error("duplicate key"), { code: 11000 });
}

function mockEndpointMatches(t, endpoints, onQuery = () => {}) {
  t.mock.method(WebhookEndpoint, "find", (filter) => ({
    limit: (value) => ({
      select: (fields) => {
        onQuery(filter, fields, value);

        const matches =
          typeof endpoints === "function" ? endpoints() : endpoints;

        return Promise.resolve(matches.slice(0, value));
      },
    }),
  }));
}

function mockConfigVersions(t, configVersions, onQuery = () => {}) {
  t.mock.method(WebhookEndpointConfig, "find", (filter) => ({
    select: (fields) => {
      onQuery(filter, fields);

      const versions =
        typeof configVersions === "function"
          ? configVersions()
          : configVersions;

      const requestedIds = new Set(filter._id.$in.map(String));

      return Promise.resolve(
        versions.filter((version) =>
          requestedIds.has(String(version._id))
        )
      );
    },
  }));
}

function mockExistingEvent(t, existingEvent, onQuery = () => {}) {
  t.mock.method(Event, "findOne", (filter) => ({
    select: (fields) => {
      onQuery(filter, fields);

      return Promise.resolve(
        typeof existingEvent === "function"
          ? existingEvent()
          : existingEvent
      );
    },
  }));
}

test("event ingestion requires authentication and an idempotency key", async () => {
  const unauthenticated = await request(baseUrl, "/api/events", {
    method: "POST",
    body: requestBody,
  });

  const missingKey = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    body: requestBody,
  });

  assert.equal(unauthenticated.status, 401);
  assert.equal(missingKey.status, 400);
});

test("event ingestion validates type, payload and allowed request fields", async () => {
  const invalidType = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    body: { eventType: "not valid", payload: {} },
  });

  const unknownField = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    body: { ...requestBody, owner: TEST_USER_ID },
  });

  const invalidPayload = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    body: { eventType: "order.created", payload: null },
  });

  assert.equal(invalidType.status, 400);
  assert.equal(unknownField.status, 400);
  assert.equal(invalidPayload.status, 400);
});

test("ingestion stores one event and pending deliveries for matching endpoints", async (t) => {
  const matchingEndpoints = [
    {
      _id: new mongoose.Types.ObjectId(),
      activeConfigVersion: new mongoose.Types.ObjectId(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      activeConfigVersion: new mongoose.Types.ObjectId(),
    },
  ];

  const matchingConfigVersions = matchingEndpoints.map((endpoint) => ({
    _id: endpoint.activeConfigVersion,
    endpoint: endpoint._id,
  }));

  let endpointQuery;

  mockEndpointMatches(t, matchingEndpoints, (filter, fields) => {
    endpointQuery = { filter, fields };
  });

  mockConfigVersions(t, matchingConfigVersions);

  let savedEvent;

  t.mock.method(Event.prototype, "save", async function () {
    await this.validate();
    savedEvent = this;
    return this;
  });

  const deliveryWrites = [];

  t.mock.method(Delivery, "updateOne", async (filter, update, options) => {
    deliveryWrites.push({ filter, update, options });
    return { upsertedCount: 1 };
  });

  t.mock.method(Event, "updateOne", async () => ({ matchedCount: 1 }));

  const response = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    headers: { "Idempotency-Key": idempotencyKey },
    body: requestBody,
  });

  assert.equal(response.status, 202);

  const result = await response.json();

  assert.equal(result.duplicate, false);
  assert.equal(result.event.deliveryCount, 2);
  assert.equal(result.event.eventType, "order.created");
  assert.equal(endpointQuery.filter.owner, TEST_USER_ID);
  assert.equal(endpointQuery.filter.enabled, true);
  assert.equal(endpointQuery.filter.eventTypes, "order.created");
  assert.equal(endpointQuery.fields, "_id +activeConfigVersion");
  assert.equal(savedEvent.deliveryCreationComplete, true);

  assert.deepEqual(
    savedEvent.deliveryEndpointIds.map(String),
    matchingEndpoints.map((endpoint) => String(endpoint._id))
  );

  assert.deepEqual(
    savedEvent.deliveryTargets.map((target) => [
      String(target.endpoint),
      String(target.configVersion),
    ]),
    matchingEndpoints.map((endpoint) => [
      String(endpoint._id),
      String(endpoint.activeConfigVersion),
    ])
  );

  assert.equal(deliveryWrites.length, 2);

  assert.ok(
    deliveryWrites.every(
      ({ filter, update, options }) =>
        update.$setOnInsert.status === "pending" &&
        update.$setOnInsert.configurationSnapshotState === "captured" &&
        matchingConfigVersions.some(
          (version) =>
            String(version._id) ===
            String(update.$setOnInsert.endpointConfigVersion)
        ) &&
        options.upsert === true &&
        filter.event.toString() === savedEvent._id.toString()
    )
  );

  assert.equal(
    JSON.stringify(result).includes("private@example.com"),
    false
  );
});

test("concurrent duplicate event inserts reuse the unique event and delivery keys", async (t) => {
  const matchedEndpoint = {
    _id: new mongoose.Types.ObjectId(),
    activeConfigVersion: new mongoose.Types.ObjectId(),
  };

  mockEndpointMatches(t, [matchedEndpoint]);

  mockConfigVersions(t, [
    {
      _id: matchedEndpoint.activeConfigVersion,
      endpoint: matchedEndpoint._id,
    },
  ]);

  let persistedEvent;

  t.mock.method(Event.prototype, "save", async function () {
    await this.validate();

    if (persistedEvent) {
      throw duplicateKeyError();
    }

    persistedEvent = this;
    return this;
  });

  mockExistingEvent(t, () => persistedEvent, (filter, fields) => {
    assert.equal(filter.owner, TEST_USER_ID);
    assert.equal(filter.idempotencyKey, idempotencyKey);

    assert.equal(
      fields,
      "+deliveryEndpointIds +deliveryTargets +deliveryCreationComplete +deliverySnapshotState"
    );
  });

  const insertedDeliveries = new Set();

  t.mock.method(Delivery, "updateOne", async (filter) => {
    insertedDeliveries.add(
      `${filter.event.toString()}:${filter.endpoint.toString()}`
    );

    return { upsertedCount: 1 };
  });

  t.mock.method(Event, "updateOne", async () => ({ matchedCount: 1 }));

  const results = await Promise.all(
    [1, 2].map(() =>
      request(baseUrl, "/api/events", {
        method: "POST",
        token,
        headers: { "Idempotency-Key": idempotencyKey },
        body: requestBody,
      })
    )
  );

  const bodies = await Promise.all(
    results.map((response) => response.json())
  );

  assert.deepEqual(
    results.map((response) => response.status).sort(),
    [200, 202]
  );

  assert.equal(bodies.filter((body) => body.duplicate).length, 1);
  assert.equal(insertedDeliveries.size, 1);
});

test("reusing an idempotency key with a different payload returns a conflict", async (t) => {
  mockEndpointMatches(t, []);

  const existingEvent = new Event({
    owner: TEST_USER_ID,
    eventType: "order.created",
    idempotencyKey,
    payload: { orderId: "different-order" },
    deliveryEndpointIds: [],
    deliveryTargets: [],
    deliveryCreationComplete: true,
    deliverySnapshotState: "captured",
  });

  await existingEvent.validate();

  t.mock.method(Event.prototype, "save", async () => {
    throw duplicateKeyError();
  });

  mockExistingEvent(t, existingEvent);

  const response = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    headers: { "Idempotency-Key": idempotencyKey },
    body: requestBody,
  });

  assert.equal(response.status, 409);

  assert.deepEqual(await response.json(), {
    success: false,
    message: "Conflict",
  });
});

test("a duplicate request repairs incomplete delivery creation from its saved endpoint snapshot", async (t) => {
  const snapshottedEndpointId = new mongoose.Types.ObjectId();
  const snapshottedConfigVersionId = new mongoose.Types.ObjectId();
  const changedConfigVersionId = new mongoose.Types.ObjectId();

  let endpointLookups = 0;

  mockEndpointMatches(
    t,
    () =>
      endpointLookups === 1
        ? [
            {
              _id: snapshottedEndpointId,
              activeConfigVersion: snapshottedConfigVersionId,
            },
          ]
        : [
            {
              _id: snapshottedEndpointId,
              activeConfigVersion: changedConfigVersionId,
            },
          ],
    () => {
      endpointLookups += 1;
    }
  );

  let persistedEvent;
  let saveCalls = 0;

  t.mock.method(Event.prototype, "save", async function () {
    await this.validate();
    saveCalls += 1;

    if (saveCalls === 1) {
      persistedEvent = this;
      return this;
    }

    throw duplicateKeyError();
  });

  mockConfigVersions(t, [
    {
      _id: snapshottedConfigVersionId,
      endpoint: snapshottedEndpointId,
    },
    {
      _id: changedConfigVersionId,
      endpoint: snapshottedEndpointId,
    },
  ]);

  mockExistingEvent(t, () => persistedEvent);

  let deliveryCalls = 0;
  let insertedConfigVersion;

  t.mock.method(Delivery, "updateOne", async (_filter, update) => {
    deliveryCalls += 1;

    if (deliveryCalls === 1) {
      throw new Error("database write failed");
    }

    insertedConfigVersion =
      update.$setOnInsert.endpointConfigVersion;

    return { upsertedCount: 1 };
  });

  t.mock.method(Event, "updateOne", async () => ({ matchedCount: 1 }));

  const firstResponse = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    headers: { "Idempotency-Key": idempotencyKey },
    body: requestBody,
  });

  assert.equal(firstResponse.status, 500);

  assert.deepEqual(await firstResponse.json(), {
    success: false,
    message: "Internal server error",
  });

  const retryResponse = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    headers: { "Idempotency-Key": idempotencyKey },
    body: requestBody,
  });

  const retryBody = await retryResponse.json();

  assert.equal(retryResponse.status, 200);
  assert.equal(retryBody.duplicate, true);
  assert.equal(retryBody.event.deliveryCount, 1);
  assert.equal(deliveryCalls, 2);
  assert.equal(endpointLookups, 2);

  assert.equal(
    String(insertedConfigVersion),
    String(snapshottedConfigVersionId)
  );

  assert.equal(
    String(persistedEvent.deliveryTargets[0].configVersion),
    String(snapshottedConfigVersionId)
  );

  assert.equal(persistedEvent.deliveryCreationComplete, true);
});

test("legacy incomplete events are not attached to current endpoint configuration", async (t) => {
  const endpoint = {
    _id: new mongoose.Types.ObjectId(),
    activeConfigVersion: new mongoose.Types.ObjectId(),
  };

  mockEndpointMatches(t, [endpoint]);

  mockConfigVersions(t, [
    {
      _id: endpoint.activeConfigVersion,
      endpoint: endpoint._id,
    },
  ]);

  const legacyEvent = new Event({
    owner: TEST_USER_ID,
    eventType: "order.created",
    idempotencyKey,
    payload: requestBody.payload,
    deliveryEndpointIds: [endpoint._id],
    deliveryCreationComplete: false,
    deliverySnapshotState: "legacy_unverified",
  });

  await legacyEvent.validate();

  t.mock.method(Event.prototype, "save", async () => {
    throw duplicateKeyError();
  });

  mockExistingEvent(t, legacyEvent);

  let deliveryWrites = 0;

  t.mock.method(Delivery, "updateOne", async () => {
    deliveryWrites += 1;
    return { upsertedCount: 1 };
  });

  const response = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    headers: { "Idempotency-Key": idempotencyKey },
    body: requestBody,
  });

  assert.equal(response.status, 409);
  assert.equal(deliveryWrites, 0);
  assert.equal(legacyEvent.deliverySnapshotState, "legacy_unverified");
});

test("completed legacy events retain idempotent duplicate responses", async (t) => {
  mockEndpointMatches(t, []);

  const legacyEvent = new Event({
    owner: TEST_USER_ID,
    eventType: "order.created",
    idempotencyKey,
    payload: requestBody.payload,
    deliveryEndpointIds: [new mongoose.Types.ObjectId()],
    deliveryTargets: [],
    deliveryCreationComplete: true,
    deliverySnapshotState: "legacy_unverified",
  });

  await legacyEvent.validate();

  t.mock.method(Event.prototype, "save", async () => {
    throw duplicateKeyError();
  });

  mockExistingEvent(t, legacyEvent);

  let deliveryWrites = 0;

  t.mock.method(Delivery, "updateOne", async () => {
    deliveryWrites += 1;
    return { upsertedCount: 1 };
  });

  const response = await request(baseUrl, "/api/events", {
    method: "POST",
    token,
    headers: { "Idempotency-Key": idempotencyKey },
    body: requestBody,
  });

  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.duplicate, true);
  assert.equal(body.event.deliveryCount, 1);
  assert.equal(deliveryWrites, 0);
});
