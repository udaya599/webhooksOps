const assert = require("node:assert/strict");
const { test } = require("node:test");
const mongoose = require("mongoose");
const app = require("../app");

async function requestHealth(readyState) {
  const previousReadyState = mongoose.connection.readyState;
  mongoose.connection.readyState = readyState;
  const server = app.listen(0, "127.0.0.1");

  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address();
    return await fetch(`http://127.0.0.1:${port}/api/health`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    mongoose.connection.readyState = previousReadyState;
  }
}

test("health reports not ready when MongoDB is disconnected", async () => {
  const response = await requestHealth(0);

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "API is not ready",
    database: "disconnected",
  });
});

test("health reports ready when MongoDB is connected", async () => {
  const response = await requestHealth(1);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    success: true,
    message: "API is healthy",
    database: "connected",
  });
});

test("malformed JSON receives a safe client error", async () => {
  const server = app.listen(0, "127.0.0.1");

  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{invalid",
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      success: false,
      message: "Invalid request",
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
