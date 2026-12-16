
const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const mongoose = require("mongoose");

const Delivery = require("../models/Delivery");
const Event = require("../models/Event");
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
const deliveryId = new mongoose.Types.ObjectId();
const eventId = new mongoose.Types.ObjectId();
const endpointId = new mongoose.Types.ObjectId();
const configId = new mongoose.Types.ObjectId();

const ownerId = new mongoose.Types.ObjectId(TEST_USER_ID);

function createDelivery(overrides = {}) {
  return {
    _id: deliveryId,
    event: eventId,
    endpoint: endpointId,
    endpointConfigVersion: configId,
    configurationSnapshotState: "captured",
    status: "failed",
    leaseOwner: null,
    leaseExpiresAt: null,
    ...overrides,
  };
}

function mockReplayRecords(t, overrides = {}) {
  const delivery = overrides.delivery || createDelivery();

  t.mock.method(Delivery, "findById", async () => delivery);

  t.mock.method(Event, "findOne", async () =>
    overrides.event === undefined ? { _id: eventId } : overrides.event
  );

  t.mock.method(WebhookEndpoint, "findOne", async () =>
    overrides.endpoint === undefined
      ? { _id: endpointId, enabled: true }
      : overrides.endpoint
  );

  t.mock.method(WebhookEndpointConfig, "findOne", async (filter) => {
    if (overrides.configQuery) {
      overrides.configQuery(filter);
    }

    return overrides.config === undefined
      ? {
          _id: configId,
          endpoint: endpointId,
          owner: ownerId,
          enabled: true,
        }
      : overrides.config;
  });
}

before(async () => {
  ({ server, baseUrl } = await startServer());
});

after(async () => {
  await stopServer(server);
});

test("replay queues an eligible failed delivery", async (t) => {
  mockReplayRecords(t);

  let capturedFilter;
  let capturedUpdate;
  let capturedOptions;

  t.mock.method(
    Delivery,
    "findOneAndUpdate",
    async (filter, update, options) => {
      capturedFilter = filter;
      capturedUpdate = update;
      capturedOptions = options;

      return {
        ...createDelivery(),
        status: "pending",
        responseStatus: null,
        errorCode: null,
      };
    }
  );

  const response = await request(
    baseUrl,
    `/api/deliveries/${deliveryId}/replay`,
    {
      method: "POST",
      token,
    }
  );

  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.message, "Delivery queued for replay");
  assert.equal(body.delivery.status, "pending");

  assert.deepEqual(capturedFilter.status, {
    $in: ["failed", "dead_letter"],
  });

  assert.equal(
    String(capturedFilter.endpointConfigVersion),
    String(configId)
  );

  assert.equal(capturedUpdate.$set.status, "pending");
  assert.equal(capturedUpdate.$set.attemptCount, 0);
  assert.equal(capturedUpdate.$set.responseStatus, null);
  assert.equal(capturedUpdate.$set.errorCode, null);
  assert.ok(capturedUpdate.$set.nextAttemptAt instanceof Date);
  assert.equal(capturedOptions.runValidators, true);
});

test("replay rejects an invalid delivery ID", async () => {
  const response = await request(
    baseUrl,
    "/api/deliveries/invalid-id/replay",
    {
      method: "POST",
      token,
    }
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Invalid delivery ID",
  });
});

test("replay does not reveal another owner's delivery", async (t) => {
  mockReplayRecords(t, { event: null });

  const response = await request(
    baseUrl,
    `/api/deliveries/${deliveryId}/replay`,
    {
      method: "POST",
      token,
    }
  );

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Delivery not found",
  });
});

test("replay rejects disabled endpoint configurations", async (t) => {
  mockReplayRecords(t, {
    config: {
      _id: configId,
      endpoint: endpointId,
      owner: ownerId,
      enabled: false,
    },
  });

  const response = await request(
    baseUrl,
    `/api/deliveries/${deliveryId}/replay`,
    {
      method: "POST",
      token,
    }
  );

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Enable the webhook endpoint before replaying",
  });
});

test("replay rejects deliveries that are not eligible", async (t) => {
  mockReplayRecords(t, {
    delivery: createDelivery({ status: "delivered" }),
  });

  t.mock.method(Delivery, "findOneAndUpdate", async () => null);

  const response = await request(
    baseUrl,
    `/api/deliveries/${deliveryId}/replay`,
    {
      method: "POST",
      token,
    }
  );

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Delivery is not eligible for replay",
  });
});

test("only one concurrent replay request can queue a delivery", async (t) => {
  mockReplayRecords(t);

  let updateCalls = 0;

  t.mock.method(Delivery, "findOneAndUpdate", async () => {
    updateCalls += 1;

    if (updateCalls === 1) {
      return {
        ...createDelivery(),
        status: "pending",
      };
    }

    return null;
  });

  const path = `/api/deliveries/${deliveryId}/replay`;

  const responses = await Promise.all([
    request(baseUrl, path, { method: "POST", token }),
    request(baseUrl, path, { method: "POST", token }),
  ]);

  const statuses = responses.map((response) => response.status).sort();

  assert.deepEqual(statuses, [200, 409]);
  assert.equal(updateCalls, 2);
});
