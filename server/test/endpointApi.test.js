const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const mongoose = require("mongoose");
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
const endpointId = "65c2a0000000000000000001";
const signingSecret = "phase-three-test-signing-secret!";

before(async () => {
  ({ server, baseUrl } = await startServer());
});

after(async () => {
  await stopServer(server);
});

test("endpoint routes require a valid JWT", async (t) => {
  let findCalled = false;
  t.mock.method(WebhookEndpoint, "find", async () => {
    findCalled = true;
    return [];
  });

  const missingToken = await request(baseUrl, "/api/endpoints");
  const invalidToken = await request(baseUrl, "/api/endpoints", {
    token: "not-a-valid-token",
  });

  assert.equal(missingToken.status, 401);
  assert.equal(invalidToken.status, 401);
  assert.equal(findCalled, false);
});

test("create rejects user-supplied ownership and invalid endpoint fields", async () => {
  const response = await request(baseUrl, "/api/endpoints", {
    method: "POST",
    token,
    body: {
      owner: "507f1f77bcf86cd799439012",
      url: "https://hooks.example.com/",
      signingSecret,
    },
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Invalid request",
  });
});

test("endpoint CRUD is scoped to the authenticated owner and hides secrets", async (t) => {
  let endpoint;
  let listFilter;
  const saveCalls = [];
  const configVersions = [];
  const endpoints = [];
  t.mock.method(WebhookEndpoint, "createIndexes", async () => []);
  t.mock.method(WebhookEndpoint, "find", (filter) => {
    listFilter = filter;
    const matches = endpoints.filter(
      (candidate) => String(candidate.owner) === String(filter.owner)
    );
    return {
      select() {
        return this;
      },
      lean() {
        return Promise.resolve(matches.map(({ quotaSlot }) => ({ quotaSlot })));
      },
      then(resolve, reject) {
        return Promise.resolve(matches).then(resolve, reject);
      },
    };
  });
  t.mock.method(WebhookEndpoint.prototype, "save", async function () {
    await this.validate();
    saveCalls.push(this);
    endpoint = this;
    if (!endpoints.includes(this)) endpoints.push(this);
    return this;
  });
  t.mock.method(WebhookEndpointConfig.prototype, "save", async function () {
    await this.validate();
    configVersions.push(this);
    return this;
  });

  const createResponse = await request(baseUrl, "/api/endpoints", {
    method: "POST",
    token,
    body: {
      url: "https://hooks.example.com/first",
      eventTypes: ["Order.Created"],
      requestTimeoutMs: 5000,
      signingSecret,
    },
  });
  const createdBody = await createResponse.json();

  assert.equal(createResponse.status, 201);
  assert.equal(endpoint.owner.toString(), TEST_USER_ID);
  assert.equal(endpoint.url, "https://hooks.example.com/first");
  assert.equal(endpoint.eventTypes[0], "order.created");
  assert.notEqual(endpoint.signingSecretEncrypted, signingSecret);
  assert.equal(configVersions.length, 1);
  const originalConfigVersion = configVersions[0];
  const pendingDelivery = new Delivery({
    event: new mongoose.Types.ObjectId(),
    endpoint: endpoint._id,
    endpointConfigVersion: originalConfigVersion._id,
    configurationSnapshotState: "captured",
  });
  await pendingDelivery.validate();
  assert.equal(
    String(endpoint.activeConfigVersion),
    String(originalConfigVersion._id)
  );
  assert.equal(originalConfigVersion.url, endpoint.url);
  assert.notEqual(originalConfigVersion.signingSecretEncrypted, signingSecret);
  assert.equal(createdBody.endpoint.signingSecretEncrypted, undefined);
  assert.equal(createdBody.endpoint.activeConfigVersion, undefined);
  assert.equal(JSON.stringify(createdBody).includes(signingSecret), false);
  assert.equal(JSON.stringify(createdBody).includes("v1:"), false);

  const listResponse = await request(baseUrl, "/api/endpoints", { token });
  const listBody = await listResponse.json();
  assert.equal(listResponse.status, 200);
  assert.equal(String(listFilter.owner), TEST_USER_ID);
  assert.equal(listBody.endpoints.length, 1);
  assert.equal(listBody.endpoints[0].signingSecretEncrypted, undefined);

  let ownerFilter;
  t.mock.method(WebhookEndpoint, "findOne", (filter) => {
    ownerFilter = filter;
    const query = Promise.resolve(endpoint);
    query.select = async () => endpoint;
    return query;
  });
  const getResponse = await request(baseUrl, `/api/endpoints/${endpointId}`, {
    token,
  });
  assert.equal(getResponse.status, 200);
  assert.equal(String(ownerFilter.owner), TEST_USER_ID);

  const updateResponse = await request(
    baseUrl,
    `/api/endpoints/${endpointId}`,
    {
      method: "PATCH",
      token,
      body: {
        url: "https://hooks.example.com/updated",
        requestTimeoutMs: 8000,
        signingSecret: `${signingSecret}-rotated`,
      },
    }
  );
  const updateBody = await updateResponse.json();
  assert.equal(updateResponse.status, 200);
  assert.equal(endpoint.url, "https://hooks.example.com/updated");
  assert.equal(endpoint.requestTimeoutMs, 8000);
  assert.equal(JSON.stringify(updateBody).includes(`${signingSecret}-rotated`), false);
  assert.equal(configVersions.length, 2);
  const updatedConfigVersion = configVersions[1];
  assert.notEqual(
    String(updatedConfigVersion._id),
    String(originalConfigVersion._id)
  );
  assert.equal(updatedConfigVersion.url, "https://hooks.example.com/updated");
  assert.equal(updatedConfigVersion.requestTimeoutMs, 8000);
  assert.notEqual(
    updatedConfigVersion.signingSecretEncrypted,
    originalConfigVersion.signingSecretEncrypted
  );

  const disableResponse = await request(
    baseUrl,
    `/api/endpoints/${endpointId}/disable`,
    { method: "PATCH", token }
  );
  assert.equal(disableResponse.status, 200);
  assert.equal(endpoint.enabled, false);

  const enableResponse = await request(
    baseUrl,
    `/api/endpoints/${endpointId}/enable`,
    { method: "PATCH", token }
  );
  assert.equal(enableResponse.status, 200);
  assert.equal(endpoint.enabled, true);
  assert.equal(configVersions.length, 4);
  assert.equal(configVersions[2].enabled, false);
  assert.equal(configVersions[3].enabled, true);
  assert.equal(originalConfigVersion.url, "https://hooks.example.com/first");
  assert.equal(
    originalConfigVersion.signingSecretEncrypted,
    configVersions[0].signingSecretEncrypted
  );

  let deleteFilter;
  t.mock.method(WebhookEndpoint, "deleteOne", async (filter) => {
    deleteFilter = filter;
    return { deletedCount: 1 };
  });
  const deleteResponse = await request(
    baseUrl,
    `/api/endpoints/${endpointId}`,
    { method: "DELETE", token }
  );
  assert.equal(deleteResponse.status, 200);
  assert.equal(String(deleteFilter.owner), TEST_USER_ID);
  assert.equal(configVersions.length, 4);
  assert.equal(pendingDelivery.status, "pending");
  assert.equal(
    String(pendingDelivery.endpointConfigVersion),
    String(originalConfigVersion._id)
  );
  assert.equal(
    configVersions.some(
      (configVersion) =>
        String(configVersion._id) === String(updatedConfigVersion._id)
    ),
    true
  );
  assert.ok(saveCalls.length >= 4);
});

test("endpoint lookup does not reveal another owner's endpoint", async (t) => {
  let lookupFilter;
  t.mock.method(WebhookEndpoint, "findOne", async (filter) => {
    lookupFilter = filter;
    return null;
  });

  const response = await request(baseUrl, `/api/endpoints/${endpointId}`, {
    token: createToken("507f1f77bcf86cd799439099"),
  });

  assert.equal(response.status, 404);
  assert.equal(String(lookupFilter.owner), "507f1f77bcf86cd799439099");
  assert.deepEqual(await response.json(), {
    success: false,
    message: "API route not found",
  });
});

test("endpoint status actions reject unexpected fields", async () => {
  const response = await request(
    baseUrl,
    `/api/endpoints/${endpointId}/disable`,
    {
      method: "PATCH",
      token,
      body: { owner: "507f1f77bcf86cd799439012" },
    }
  );

  assert.equal(response.status, 400);
});
