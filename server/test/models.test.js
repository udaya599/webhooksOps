const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { test } = require("node:test");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const Delivery = require("../models/Delivery");
const Event = require("../models/Event");
const User = require("../models/User");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");

const owner = new mongoose.Types.ObjectId();
const eventId = new mongoose.Types.ObjectId();
const endpointId = new mongoose.Types.ObjectId();
const configVersionId = new mongoose.Types.ObjectId();

test("User requires a bcrypt hash and normalizes email", async () => {
  const passwordHash = bcrypt.hashSync("test-password", 4);
  const user = new User({
    email: "  USER@Example.COM ",
    passwordHash,
  });

  await user.validate();

  assert.equal(user.email, "user@example.com");
  assert.equal(user.role, "user");
  assert.equal(user.schema.options.timestamps, true);
  assert.equal(user.toJSON().passwordHash, undefined);
  assert.equal(user.toObject().passwordHash, undefined);
  assert.equal(User.schema.path("passwordHash").options.select, false);

  await assert.rejects(new User({ email: "user@example.com" }).validate());
  await assert.rejects(
    new User({ email: "user@example.com", passwordHash: "plaintext" }).validate()
  );
  await assert.rejects(
    new User({ email: "not-an-email", passwordHash }).validate()
  );
  await assert.rejects(
    new User({ email: "user@example.com", passwordHash, role: "owner" }).validate()
  );
});

test("User declares a unique email index", () => {
  const indexes = User.schema.indexes();

  assert.ok(
    indexes.some(
      ([keys, options]) =>
        keys.email === 1 &&
        options.unique === true &&
        options.name === "uniq_users_email"
    )
  );
});

test("WebhookEndpoint validates fields and encrypts secrets at rest", async () => {
  const previousKey = process.env.ENDPOINT_SECRET_ENCRYPTION_KEY;
  const secret = "a".repeat(32);
  process.env.ENDPOINT_SECRET_ENCRYPTION_KEY =
    crypto.randomBytes(32).toString("base64");

  try {
    const endpoint = new WebhookEndpoint({
      owner,
      url: "https://hooks.example.com/events",
      eventTypes: ["order.created"],
      activeConfigVersion: configVersionId,
      quotaSlot: 0,
    });
    endpoint.setSigningSecret(secret);
    await endpoint.validate();

    assert.notEqual(endpoint.signingSecretEncrypted, secret);
    assert.match(endpoint.signingSecretEncrypted, /^v1:/);
    assert.equal(endpoint.getSigningSecret(), secret);
    assert.equal(
      String(endpoint.activeConfigVersion),
      String(configVersionId)
    );
    assert.equal(endpoint.requestTimeoutMs, 10000);
    assert.equal(endpoint.schema.options.optimisticConcurrency, true);
    assert.equal(endpoint.toJSON().signingSecretEncrypted, undefined);
    assert.equal(endpoint.toObject().signingSecretEncrypted, undefined);
    assert.equal(
      WebhookEndpoint.schema.path("signingSecretEncrypted").options.select,
      false
    );

    const configVersion = new WebhookEndpointConfig({
      endpoint: endpoint._id,
      owner,
      url: endpoint.url,
      enabled: endpoint.enabled,
      eventTypes: endpoint.eventTypes,
      requestTimeoutMs: endpoint.requestTimeoutMs,
      signingSecretEncrypted: endpoint.signingSecretEncrypted,
    });
    await configVersion.validate();
    assert.equal(configVersion.getSigningSecret(), secret);
    assert.equal(configVersion.toJSON().signingSecretEncrypted, undefined);
    assert.equal(configVersion.toObject().signingSecretEncrypted, undefined);
    assert.equal(JSON.stringify(configVersion).includes(secret), false);
    assert.equal(
      WebhookEndpointConfig.schema.path("signingSecretEncrypted").options
        .select,
      false
    );
    assert.equal(
      configVersion.schema.path("url").options.immutable,
      true
    );

    await assert.rejects(
      new WebhookEndpoint({
        url: "file:///etc/passwd",
        signingSecretEncrypted: endpoint.signingSecretEncrypted,
      }).validate()
    );
    await assert.rejects(
      new WebhookEndpoint({
        owner,
        url: "https://user:password@hooks.example.com/",
        signingSecretEncrypted: endpoint.signingSecretEncrypted,
      }).validate()
    );
    await assert.rejects(
      new WebhookEndpoint({
        owner,
        url: "https://hooks.example.com/",
        signingSecretEncrypted: endpoint.signingSecretEncrypted,
        requestTimeoutMs: 30001,
      }).validate()
    );
    await assert.rejects(
      new WebhookEndpoint({
        owner,
        url: "https://hooks.example.com/",
        signingSecretEncrypted: endpoint.signingSecretEncrypted,
        activeConfigVersion: configVersionId,
        quotaSlot: 100,
      }).validate()
    );
    await assert.rejects(
      new WebhookEndpoint({
        owner,
        url: "https://hooks.example.com/",
        signingSecretEncrypted: endpoint.signingSecretEncrypted,
        activeConfigVersion: configVersionId,
        quotaSlot: 1.5,
      }).validate()
    );
    assert.throws(() => endpoint.setSigningSecret("too-short"));

    await assert.rejects(
      new WebhookEndpoint({
        owner,
        url: "https://hooks.example.com/",
        signingSecretEncrypted: secret,
      }).validate()
    );

    delete process.env.ENDPOINT_SECRET_ENCRYPTION_KEY;
    const unconfiguredEndpoint = new WebhookEndpoint();
    assert.throws(() => unconfiguredEndpoint.setSigningSecret(secret));
    assert.equal(unconfiguredEndpoint.signingSecretEncrypted, undefined);
  } finally {
    if (previousKey === undefined) {
      delete process.env.ENDPOINT_SECRET_ENCRYPTION_KEY;
    } else {
      process.env.ENDPOINT_SECRET_ENCRYPTION_KEY = previousKey;
    }
  }
});

test("WebhookEndpoint declares owner and event subscription indexes", () => {
  const indexes = WebhookEndpoint.schema.indexes();

  assert.ok(indexes.some(([keys]) => keys.owner === 1 && keys.enabled === 1));
  assert.ok(
    indexes.some(([keys]) => keys.enabled === 1 && keys.eventTypes === 1)
  );
  assert.ok(
    indexes.some(
      ([keys, options]) =>
        keys.owner === 1 &&
        keys.quotaSlot === 1 &&
        options.unique === true &&
        options.name === "uniq_endpoint_owner_quota_slot" &&
        options.partialFilterExpression?.quotaSlot?.$exists === true
    )
  );
});

test("Event computes a stable SHA-256 payload hash and validates size", async () => {
  const event = new Event({
    owner,
    eventType: " Order.Created ",
    idempotencyKey: "request-key-1",
    payload: { z: 2, a: { value: true } },
    deliveryTargets: [],
    deliverySnapshotState: "captured",
  });
  await event.validate();

  const expectedHash = crypto
    .createHash("sha256")
    .update('{"a":{"value":true},"z":2}')
    .digest("hex");
  assert.equal(event.eventType, "order.created");
  assert.equal(event.payloadHash, expectedHash);
  assert.equal(event.toJSON().deliveryTargets, undefined);
  assert.equal(event.toJSON().deliverySnapshotState, undefined);

  await assert.rejects(
    new Event({
      owner,
      eventType: "order.created",
      idempotencyKey: "request-key-2",
      payload: { content: "x".repeat(256 * 1024) },
      deliveryTargets: [],
      deliverySnapshotState: "captured",
    }).validate()
  );
  const sparsePayload = [];
  sparsePayload.length = 1;
  await assert.rejects(
    new Event({
      owner,
      eventType: "order.created",
      idempotencyKey: "request-key-3",
      payload: { values: sparsePayload },
      deliveryTargets: [],
      deliverySnapshotState: "captured",
    }).validate()
  );
  await assert.rejects(
    new Event({
      owner,
      eventType: "order.created",
      idempotencyKey: "bad key",
      payload: {},
      deliveryTargets: [],
      deliverySnapshotState: "captured",
    }).validate()
  );
  await assert.rejects(new Event({ owner }).validate());
});

test("Event declares a unique owner and idempotency-key index", () => {
  const indexes = Event.schema.indexes();

  assert.ok(
    indexes.some(
      ([keys, options]) =>
        keys.owner === 1 &&
        keys.idempotencyKey === 1 &&
        options.unique === true &&
        options.name === "uniq_events_owner_idempotency"
    )
  );
});

test("Delivery validates status, attempts, and processing leases", async () => {
  const delivery = new Delivery({
    event: eventId,
    endpoint: endpointId,
    endpointConfigVersion: configVersionId,
    configurationSnapshotState: "captured",
  });
  await delivery.validate();
  assert.equal(delivery.status, "pending");
  assert.equal(delivery.attemptCount, 0);
  assert.equal(delivery.configurationSnapshotState, "captured");

  await assert.rejects(
    new Delivery({
      event: eventId,
      endpoint: endpointId,
      endpointConfigVersion: configVersionId,
      configurationSnapshotState: "captured",
      status: "queued",
    }).validate()
  );
  await assert.rejects(new Delivery().validate());
  await assert.rejects(
    new Delivery({
      event: eventId,
      endpoint: endpointId,
      endpointConfigVersion: configVersionId,
      configurationSnapshotState: "captured",
      attemptCount: -1,
    }).validate()
  );
  await assert.rejects(
    new Delivery({
      event: eventId,
      endpoint: endpointId,
      endpointConfigVersion: configVersionId,
      configurationSnapshotState: "captured",
      status: "processing",
    }).validate()
  );
  const processingDelivery = new Delivery({
    event: eventId,
    endpoint: endpointId,
    endpointConfigVersion: configVersionId,
    configurationSnapshotState: "captured",
    status: "processing",
    leaseOwner: "worker-1",
    leaseExpiresAt: new Date(Date.now() + 60000),
  });
  await processingDelivery.validate();

  await assert.rejects(
    new Delivery({
      event: eventId,
      endpoint: endpointId,
      endpointConfigVersion: configVersionId,
      configurationSnapshotState: "captured",
      leaseOwner: "worker-1",
      leaseExpiresAt: new Date(Date.now() + 60000),
    }).validate()
  );
  await assert.rejects(
    new Delivery({
      event: eventId,
      endpoint: endpointId,
      endpointConfigVersion: configVersionId,
      configurationSnapshotState: "captured",
      responseStatus: 700,
    }).validate()
  );
});

test("Delivery declares unique, pending-work, and expired-lease indexes", () => {
  const indexes = Delivery.schema.indexes();

  assert.ok(
    indexes.some(
      ([keys, options]) =>
        keys.event === 1 &&
        keys.endpoint === 1 &&
        options.unique === true &&
        options.name === "uniq_deliveries_event_endpoint"
    )
  );
  assert.ok(
    indexes.some(
      ([keys, options]) =>
        keys.nextAttemptAt === 1 &&
        keys.createdAt === 1 &&
        options.partialFilterExpression?.status === "pending"
    )
  );
  assert.ok(
    indexes.some(
      ([keys, options]) =>
        keys.leaseExpiresAt === 1 &&
        options.partialFilterExpression?.status === "processing"
    )
  );
  assert.deepEqual(Delivery.getAutoSendFilter(), {
    status: "pending",
    configurationSnapshotState: "captured",
    endpointConfigVersion: { $type: "objectId" },
  });
});

test("WebhookEndpointConfig keeps immutable encrypted configuration versions", async () => {
  const configVersion = new WebhookEndpointConfig({
    endpoint: endpointId,
    owner,
    url: "https://hooks.example.com/events",
    enabled: true,
    eventTypes: ["order.created"],
    requestTimeoutMs: 10000,
    signingSecretEncrypted:
      "v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA:AA",
  });

  await configVersion.validate();
  assert.equal(configVersion.toJSON().signingSecretEncrypted, undefined);
  assert.equal(configVersion.toObject().signingSecretEncrypted, undefined);

  const indexes = WebhookEndpointConfig.schema.indexes();
  assert.ok(indexes.some(([keys]) => keys.endpoint === 1));
});
