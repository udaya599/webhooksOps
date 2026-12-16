const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { after, before, test } = require("node:test");
const mongoose = require("mongoose");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");
const endpointService = require("../services/webhookEndpointService");

const signingSecret = "quota-test-signing-secret-123456";
const endpointInput = {
  url: "https://hooks.example.com/events",
  eventTypes: ["order.created"],
  signingSecret,
};
let previousEncryptionKey;

before(() => {
  previousEncryptionKey = process.env.ENDPOINT_SECRET_ENCRYPTION_KEY;
  process.env.ENDPOINT_SECRET_ENCRYPTION_KEY =
    crypto.randomBytes(32).toString("base64");
});

after(() => {
  if (previousEncryptionKey === undefined) {
    delete process.env.ENDPOINT_SECRET_ENCRYPTION_KEY;
  } else {
    process.env.ENDPOINT_SECRET_ENCRYPTION_KEY = previousEncryptionKey;
  }
});

function installEndpointMocks(
  t,
  initialEndpoints = [],
  { saveEndpoint, deleteConfigVersion } = {}
) {
  const endpoints = [...initialEndpoints];
  const configVersions = [];

  const createIndexesMock = t.mock.method(
    WebhookEndpoint,
    "createIndexes",
    async () => []
  );
  t.mock.method(WebhookEndpoint, "find", (filter) => ({
    select(fields) {
      assert.equal(fields, "quotaSlot");
      return this;
    },
    lean() {
      return Promise.resolve(
        endpoints
          .filter(
            (endpoint) => String(endpoint.owner) === String(filter.owner)
          )
          .map(({ quotaSlot }) => ({ quotaSlot }))
      );
    },
  }));
  t.mock.method(WebhookEndpoint.prototype, "save", async function () {
    await this.validate();
    if (saveEndpoint) return saveEndpoint(this, endpoints);

    const duplicate = endpoints.find(
      (endpoint) =>
        endpoint !== this &&
        String(endpoint.owner) === String(this.owner) &&
        endpoint.quotaSlot === this.quotaSlot
    );
    if (duplicate) {
      throw Object.assign(new Error("duplicate quota slot"), {
        code: 11000,
        keyPattern: { owner: 1, quotaSlot: 1 },
      });
    }

    if (!endpoints.includes(this)) endpoints.push(this);
    return this;
  });
  t.mock.method(WebhookEndpointConfig.prototype, "save", async function () {
    await this.validate();
    configVersions.push(this);
    return this;
  });
  t.mock.method(WebhookEndpointConfig, "deleteOne", async ({ _id }) => {
    if (deleteConfigVersion) {
      return deleteConfigVersion({ _id }, configVersions);
    }
    const index = configVersions.findIndex(
      (config) => String(config._id) === String(_id)
    );
    if (index >= 0) configVersions.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  });
  t.mock.method(WebhookEndpoint, "deleteOne", async (filter) => {
    const index = endpoints.findIndex(
      (endpoint) =>
        String(endpoint._id) === String(filter._id) &&
        String(endpoint.owner) === String(filter.owner)
    );
    if (index >= 0) endpoints.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  });

  return { endpoints, configVersions, createIndexesMock };
}

test("an owner can create 100 endpoints and the 101st is rejected", async (t) => {
  const { endpoints } = installEndpointMocks(t);
  const ownerId = new mongoose.Types.ObjectId();

  for (let index = 0; index < 100; index += 1) {
    await endpointService.createEndpoint(ownerId, endpointInput);
  }

  assert.equal(endpoints.length, 100);
  assert.deepEqual(
    endpoints.map(({ quotaSlot }) => quotaSlot).sort((a, b) => a - b),
    Array.from({ length: 100 }, (_, index) => index)
  );
  await assert.rejects(
    endpointService.createEndpoint(ownerId, endpointInput),
    (error) => error.statusCode === 409
  );
  assert.equal(endpoints.length, 100);
});

test("deleting an endpoint releases its quota slot", async (t) => {
  const { endpoints, configVersions } = installEndpointMocks(t);
  const ownerId = new mongoose.Types.ObjectId();
  const original = await endpointService.createEndpoint(ownerId, endpointInput);
  const originalConfigVersion = original.activeConfigVersion;

  await endpointService.deleteEndpoint(ownerId, original._id.toString());
  const replacement = await endpointService.createEndpoint(ownerId, endpointInput);

  assert.equal(replacement.quotaSlot, 0);
  assert.equal(endpoints.length, 1);
  assert.equal(configVersions.length, 2);
  assert.ok(
    configVersions.some(
      (config) => String(config._id) === String(originalConfigVersion)
    )
  );
});

test("concurrent endpoint creation cannot claim the same owner slot", async (t) => {
  const { endpoints } = installEndpointMocks(t);
  const ownerId = new mongoose.Types.ObjectId();

  const created = await Promise.all([
    endpointService.createEndpoint(ownerId, endpointInput),
    endpointService.createEndpoint(ownerId, endpointInput),
  ]);

  assert.deepEqual(
    created.map(({ quotaSlot }) => quotaSlot).sort((a, b) => a - b),
    [0, 1]
  );
  assert.equal(endpoints.length, 2);
});

test("different owners can allocate the same quota slot", async (t) => {
  const { endpoints } = installEndpointMocks(t);
  const [first, second] = await Promise.all([
    endpointService.createEndpoint(new mongoose.Types.ObjectId(), endpointInput),
    endpointService.createEndpoint(new mongoose.Types.ObjectId(), endpointInput),
  ]);

  assert.equal(first.quotaSlot, 0);
  assert.equal(second.quotaSlot, 0);
  assert.equal(endpoints.length, 2);
});

test("endpoint creation does not initialize database indexes", async (t) => {
  const { createIndexesMock } = installEndpointMocks(t);

  await endpointService.createEndpoint(
    new mongoose.Types.ObjectId(),
    endpointInput
  );

  assert.equal(createIndexesMock.mock.callCount(), 0);
});

test("a non-quota endpoint save failure cleans up its config and preserves the original error", async (t) => {
  const originalError = new Error("endpoint save failed");
  let cleanupCalls = 0;
  const { configVersions } = installEndpointMocks(t, [], {
    saveEndpoint: async () => {
      throw originalError;
    },
    deleteConfigVersion: async ({ _id }, versions) => {
      cleanupCalls += 1;
      const index = versions.findIndex(
        (config) => String(config._id) === String(_id)
      );
      if (index >= 0) versions.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0 };
    },
  });

  await assert.rejects(
    endpointService.createEndpoint(new mongoose.Types.ObjectId(), endpointInput),
    (error) => error === originalError
  );
  assert.equal(cleanupCalls, 1);
  assert.equal(configVersions.length, 0);
});

test("config cleanup failures are logged safely without replacing the endpoint save error", async (t) => {
  const originalError = new Error("endpoint save failed");
  const logged = [];
  installEndpointMocks(t, [], {
    saveEndpoint: async () => {
      throw originalError;
    },
    deleteConfigVersion: async () => {
      throw new Error("sensitive database details");
    },
  });
  t.mock.method(console, "error", (...args) => logged.push(args));

  await assert.rejects(
    endpointService.createEndpoint(new mongoose.Types.ObjectId(), endpointInput),
    (error) => error === originalError
  );
  assert.deepEqual(logged, [
    ["Failed to clean up unused endpoint configuration version"],
  ]);
});

test("duplicate errors from other indexes are not retried as quota conflicts", async (t) => {
  const duplicateIdError = Object.assign(new Error("duplicate endpoint id"), {
    code: 11000,
    keyPattern: { _id: 1 },
  });
  let saveCalls = 0;
  const { configVersions } = installEndpointMocks(t, [], {
    saveEndpoint: async () => {
      saveCalls += 1;
      throw duplicateIdError;
    },
  });

  await assert.rejects(
    endpointService.createEndpoint(new mongoose.Types.ObjectId(), endpointInput),
    (error) => error === duplicateIdError
  );
  assert.equal(saveCalls, 1);
  assert.equal(configVersions.length, 0);
});

test("a logging failure does not replace the endpoint save error", async (t) => {
  const originalError = new Error("endpoint save failed");
  installEndpointMocks(t, [], {
    saveEndpoint: async () => {
      throw originalError;
    },
    deleteConfigVersion: async () => {
      throw new Error("cleanup failed");
    },
  });
  t.mock.method(console, "error", () => {
    throw new Error("logging failed");
  });

  await assert.rejects(
    endpointService.createEndpoint(new mongoose.Types.ObjectId(), endpointInput),
    (error) => error === originalError
  );
});
