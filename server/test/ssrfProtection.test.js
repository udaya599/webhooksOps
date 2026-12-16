const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  isPublicIp,
  validateOutboundUrl,
} = require("../utils/ssrfProtection");

test("allows public IP addresses", () => {
  assert.equal(isPublicIp("8.8.8.8"), true);
  assert.equal(isPublicIp("1.1.1.1"), true);
});

test("blocks private and loopback IP addresses", () => {
  assert.equal(isPublicIp("127.0.0.1"), false);
  assert.equal(isPublicIp("10.0.0.1"), false);
  assert.equal(isPublicIp("192.168.1.1"), false);
});

test("blocks cloud metadata and reserved IP addresses", () => {
  assert.equal(isPublicIp("169.254.169.254"), false);
  assert.equal(isPublicIp("192.0.2.1"), false);
  assert.equal(isPublicIp("198.51.100.1"), false);
  assert.equal(isPublicIp("203.0.113.1"), false);
});

test("accepts a public IP webhook URL and returns its address", async () => {
  const result = await validateOutboundUrl(
    "https://8.8.8.8/webhook"
  );

  assert.equal(result.url.protocol, "https:");
  assert.equal(result.addresses.length, 1);
  assert.equal(result.addresses[0].address, "8.8.8.8");
});

test("rejects localhost webhook URLs", async () => {
  await assert.rejects(
    validateOutboundUrl("http://localhost:5000/webhook"),
    /Private network destinations/
  );
});

test("rejects private IP webhook URLs", async () => {
  await assert.rejects(
    validateOutboundUrl("http://127.0.0.1/webhook"),
    /Private network destinations/
  );
});

test("rejects unsupported protocols", async () => {
  await assert.rejects(
    validateOutboundUrl("ftp://8.8.8.8/file"),
    /Unsupported webhook URL/
  );
});

test("rejects URLs containing credentials", async () => {
  await assert.rejects(
    validateOutboundUrl("https://user:pass@8.8.8.8/webhook"),
    /Unsupported webhook URL/
  );
});