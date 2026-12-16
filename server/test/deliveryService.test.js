const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  createSignature,
} = require("../services/deliveryService");

test("creates a deterministic SHA-256 HMAC signature", () => {
  const first = createSignature(
    "test-payload",
    "test-secret",
    "1700000000"
  );

  const second = createSignature(
    "test-payload",
    "test-secret",
    "1700000000"
  );

  assert.equal(first, second);
  assert.equal(first.length, 64);
});

test("signature changes when payload changes", () => {
  const first = createSignature(
    "payload-one",
    "test-secret",
    "1700000000"
  );

  const second = createSignature(
    "payload-two",
    "test-secret",
    "1700000000"
  );

  assert.notEqual(first, second);
});

test("signature changes when secret changes", () => {
  const first = createSignature(
    "test-payload",
    "secret-one",
    "1700000000"
  );

  const second = createSignature(
    "test-payload",
    "secret-two",
    "1700000000"
  );

  assert.notEqual(first, second);
});

test("signature changes when timestamp changes", () => {
  const first = createSignature(
    "test-payload",
    "test-secret",
    "1700000000"
  );

  const second = createSignature(
    "test-payload",
    "test-secret",
    "1700000001"
  );

  assert.notEqual(first, second);
});