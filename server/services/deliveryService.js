
const crypto = require("node:crypto");
const https = require("node:https");
const http = require("node:http");
const net = require("node:net");
const tls = require("node:tls");
const { validateOutboundUrl } = require("../utils/ssrfProtection");

const MAX_RESPONSE_BYTES = 64 * 1024;

function createSignature(payload, secret, timestamp) {
  const signedContent = `${timestamp}.${payload}`;

  return crypto
    .createHmac("sha256", secret)
    .update(signedContent)
    .digest("hex");
}

function sendHttpRequest(url, addresses, body, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === "https:";
    const transport = isHttps ? https : http;

    let settled = false;
    let responseSize = 0;
    const responseChunks = [];

    const address = addresses[0];

    const request = transport.request(
      {
        protocol: url.protocol,
        hostname: address.address,
        family: address.family,
        port: url.port || (isHttps ? 443 : 80),
        method: "POST",
        path: `${url.pathname}${url.search}`,
        headers: {
          ...headers,
          Host: url.host,
        },
        timeout: timeoutMs,
        agent: false,
        ...(isHttps
          ? {
              servername: net.isIP(url.hostname.replace(/^\[|\]$/g, ""))
                ? undefined
                : url.hostname,
              checkServerIdentity: (hostname, cert) =>
                tls.checkServerIdentity(hostname, cert),
            }
          : {}),
      },
      (response) => {
        response.on("data", (chunk) => {
          responseSize += chunk.length;

          if (responseSize > MAX_RESPONSE_BYTES) {
            request.destroy(new Error("Webhook response exceeded size limit"));
            return;
          }

          responseChunks.push(chunk);
        });

        response.on("end", () => {
          if (settled) return;
          settled = true;

          resolve({
            statusCode: response.statusCode,
            body: Buffer.concat(responseChunks).toString("utf8"),
          });
        });

        response.on("error", (error) => {
          if (settled) return;
          settled = true;
          reject(error);
        });
      }
    );

    request.on("timeout", () => {
      request.destroy(new Error("Webhook request timed out"));
    });

    request.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });

    request.end(body);
  });
}

async function sendWebhook({ url, secret, payload, timeoutMs }) {
  const validated = await validateOutboundUrl(url);
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createSignature(body, secret, timestamp);

  const result = await sendHttpRequest(
    validated.url,
    validated.addresses,
    body,
    {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
      "User-Agent": "WebhookOps/1.0",
      "X-WebhookOps-Timestamp": timestamp,
      "X-WebhookOps-Signature": `sha256=${signature}`,
    },
    timeoutMs
  );

  return result;
}

module.exports = {
  sendWebhook,
  createSignature,
};
