const Delivery = require("../models/Delivery");
const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  getRetryDelay,
  isRetryableStatus,
  recoverExhaustedLeases,
} = require("../services/deliveryWorker");

test("retry delay increases exponentially", () => {
  assert.equal(getRetryDelay(1), 1000);
  assert.equal(getRetryDelay(2), 2000);
  assert.equal(getRetryDelay(3), 4000);
  assert.equal(getRetryDelay(4), 8000);
});

test("retry delay never exceeds one hour", () => {
  assert.equal(getRetryDelay(20), 60 * 60 * 1000);
});

test("server and temporary HTTP errors are retryable", () => {
  assert.equal(isRetryableStatus(408), true);
  assert.equal(isRetryableStatus(425), true);
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(500), true);
  assert.equal(isRetryableStatus(502), true);
  assert.equal(isRetryableStatus(503), true);
});

test("successful and permanent client HTTP statuses are not retryable", () => {
  assert.equal(isRetryableStatus(200), false);
  assert.equal(isRetryableStatus(201), false);
  assert.equal(isRetryableStatus(400), false);
  assert.equal(isRetryableStatus(401), false);
  assert.equal(isRetryableStatus(403), false);
  assert.equal(isRetryableStatus(404), false);
});
test("exhausted expired leases are moved to dead letter", async () => {
  const originalUpdateMany = Delivery.updateMany;
  let capturedFilter;
  let capturedUpdate;

  try {
    Delivery.updateMany = async (filter, update) => {
      capturedFilter = filter;
      capturedUpdate = update;
      return { modifiedCount: 1 };
    };

    await recoverExhaustedLeases();

    assert.equal(capturedFilter.status, "processing");
    assert.equal(capturedFilter.attemptCount.$gte, 8);
    assert.equal(
      capturedFilter.configurationSnapshotState,
      "captured"
    );

    assert.equal(capturedUpdate.$set.status, "dead_letter");
    assert.equal(capturedUpdate.$set.errorCode, "worker_error");
    assert.equal(capturedUpdate.$set.leaseOwner, null);
    assert.equal(capturedUpdate.$set.leaseExpiresAt, null);

    assert.ok(capturedFilter.leaseExpiresAt.$lte instanceof Date);
  } finally {
    Delivery.updateMany = originalUpdateMany;
  }
});