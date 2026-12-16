const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

const JWT_SECRET = crypto.randomBytes(32).toString("base64");
const JWT_ISSUER = "webhookops-api";
const TEST_USER_ID = "507f1f77bcf86cd799439011";

process.env.JWT_SECRET = JWT_SECRET;
process.env.ENDPOINT_SECRET_ENCRYPTION_KEY =
  crypto.randomBytes(32).toString("base64");

const app = require("../app");

function createToken(userId = TEST_USER_ID) {
  return jwt.sign({}, JWT_SECRET, {
    algorithm: "HS256",
    issuer: JWT_ISSUER,
    subject: userId,
    expiresIn: "1h",
  });
}

async function startServer() {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
}

function stopServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function request(
  baseUrl,
  path,
  { method = "GET", token, body, headers: extraHeaders = {} } = {}
) {
  const headers = { ...extraHeaders };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";

  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

module.exports = {
  JWT_SECRET,
  TEST_USER_ID,
  app,
  createToken,
  request,
  startServer,
  stopServer,
};
