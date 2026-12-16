const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { after, before, test } = require("node:test");
const User = require("../models/User");
const {
  JWT_SECRET,
  app,
  request,
  startServer,
  stopServer,
} = require("../helpers/apiTestUtils");

let server;
let baseUrl;

before(async () => {
  ({ server, baseUrl } = await startServer());
});

after(async () => {
  await stopServer(server);
});

test("registration hashes the password and returns a signed token", async (t) => {
  let savedUser;
  t.mock.method(User.prototype, "save", async function () {
    await this.validate();
    savedUser = this;
    return this;
  });

  const response = await request(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: "  Alice@Example.com ", password: "correct-horse" },
  });
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.user.email, "alice@example.com");
  assert.equal(result.user.role, "user");
  assert.equal(typeof result.token, "string");
  assert.notEqual(savedUser.passwordHash, "correct-horse");
  assert.equal(savedUser.passwordHash.length, 60);
  assert.equal(result.user.passwordHash, undefined);
  assert.equal(JSON.stringify(result).includes("correct-horse"), false);
  assert.equal(
    require("jsonwebtoken").verify(result.token, JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: "webhookops-api",
    }).sub,
    savedUser._id.toString()
  );
});

test("registration rejects invalid fields and user-supplied roles", async () => {
  const response = await request(baseUrl, "/api/auth/register", {
    method: "POST",
    body: {
      email: "alice@example.com",
      password: "short",
      role: "admin",
    },
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Invalid request",
  });
});

test("registration returns a safe conflict for duplicate email", async (t) => {
  t.mock.method(User.prototype, "save", async () => {
    throw Object.assign(new Error("duplicate key contains private details"), {
      code: 11000,
    });
  });

  const response = await request(baseUrl, "/api/auth/register", {
    method: "POST",
    body: { email: "alice@example.com", password: "correct-horse" },
  });

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    success: false,
    message: "Conflict",
  });
});

test("login verifies the password and issues a JWT", async (t) => {
  const passwordHash = await bcrypt.hash("correct-horse", 12);
  const user = new User({
    email: "alice@example.com",
    passwordHash,
  });
  t.mock.method(User, "findOne", () => ({
    select: (fields) => {
      assert.equal(fields, "+passwordHash");
      return Promise.resolve(user);
    },
  }));

  const response = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "ALICE@example.com", password: "correct-horse" },
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.user.email, "alice@example.com");
  assert.equal(result.user.passwordHash, undefined);
  assert.equal(typeof result.token, "string");
});

test("login uses the same safe error for unknown users and wrong passwords", async (t) => {
  t.mock.method(User, "findOne", () => ({
    select: () => Promise.resolve(null),
  }));

  const unknownUserResponse = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "missing@example.com", password: "correct-horse" },
  });
  assert.equal(unknownUserResponse.status, 401);
  const unknownUserBody = await unknownUserResponse.json();

  const passwordHash = await bcrypt.hash("correct-horse", 12);
  const user = new User({ email: "alice@example.com", passwordHash });
  User.findOne.mock.mockImplementation(() => ({
    select: () => Promise.resolve(user),
  }));

  const wrongPasswordResponse = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { email: "alice@example.com", password: "wrong-password" },
  });

  assert.equal(wrongPasswordResponse.status, 401);
  assert.deepEqual(await wrongPasswordResponse.json(), unknownUserBody);
});
