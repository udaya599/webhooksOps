const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { test } = require("node:test");
const { validateEnvironment } = require("../config/env");
const { isStrongSecretKey } = require("../utils/secretKey");

test("secret keys require canonical base64-encoded high-entropy bytes", () => {
  const jwtSecret = crypto.randomBytes(48).toString("base64");
  const endpointKey = crypto.randomBytes(32).toString("base64");

  assert.equal(isStrongSecretKey(jwtSecret), true);
  assert.equal(isStrongSecretKey(endpointKey, { exactBytes: 32 }), true);
  assert.equal(isStrongSecretKey("change-me"), false);
  assert.equal(
    isStrongSecretKey(Buffer.alloc(32).toString("base64")),
    false
  );
  assert.equal(
    isStrongSecretKey(
      Buffer.from("0123456789abcdef".repeat(2)).toString("base64")
    ),
    false
  );
  assert.equal(
    isStrongSecretKey(
      Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString(
        "base64"
      )
    ),
    false
  );
  assert.equal(isStrongSecretKey(endpointKey, { exactBytes: 48 }), false);
});

test("startup validation requires strong JWT and endpoint encryption keys", () => {
  const names = [
    "MONGO_URI",
    "JWT_SECRET",
    "CLIENT_URL",
    "ENDPOINT_SECRET_ENCRYPTION_KEY",
  ];
  const previous = Object.fromEntries(
    names.map((name) => [name, process.env[name]])
  );

  try {
    process.env.MONGO_URI = "mongodb://127.0.0.1/webhookops_test";
    process.env.CLIENT_URL = "http://localhost:3000";
    process.env.JWT_SECRET = crypto.randomBytes(32).toString("base64");
    process.env.ENDPOINT_SECRET_ENCRYPTION_KEY =
      crypto.randomBytes(32).toString("base64");
    assert.doesNotThrow(validateEnvironment);

    process.env.ENDPOINT_SECRET_ENCRYPTION_KEY =
      Buffer.alloc(32).toString("base64");
    assert.throws(validateEnvironment, /ENDPOINT_SECRET_ENCRYPTION_KEY/);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = previous[name];
      }
    }
  }
});
