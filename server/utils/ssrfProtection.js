
const dns = require("node:dns").promises;
const net = require("node:net");
const ipaddr = require("ipaddr.js");

function isPublicIp(address) {
  if (net.isIP(address) === 0) return false;

  try {
    let parsed = ipaddr.parse(address);

    if (parsed.kind() === "ipv6" && parsed.isIPv4MappedAddress()) {
      parsed = parsed.toIPv4Address();
    }

    return parsed.range() === "unicast";
  } catch {
    return false;
  }
}

async function validateOutboundUrl(value) {
  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid webhook URL");
  }

  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password
  ) {
    throw new Error("Unsupported webhook URL");
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Private network destinations are not allowed");
  }

  let addresses;

  if (net.isIP(hostname)) {
    if (!isPublicIp(hostname)) {
      throw new Error("Private network destinations are not allowed");
    }

    addresses = [{ address: hostname, family: net.isIP(hostname) }];
  } else {
    try {
      addresses = await dns.lookup(hostname, {
        all: true,
        verbatim: true,
      });
    } catch {
      throw new Error("Webhook hostname could not be resolved");
    }
  }

  if (
    addresses.length === 0 ||
    addresses.some(({ address }) => !isPublicIp(address))
  ) {
    throw new Error("Webhook hostname resolves to a restricted address");
  }

  return { url, addresses };
}

module.exports = {
  isPublicIp,
  validateOutboundUrl,
};
