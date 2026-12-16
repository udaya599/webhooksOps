const crypto = require("crypto");
const mongoose = require("mongoose");
const { isStrongSecretKey } = require("../utils/secretKey");

const encryptedSecretPattern =
  /^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]+$/;
const eventTypePattern = /^[a-z0-9][a-z0-9_.-]*$/;

function getEncryptionKey() {
  const encodedKey = process.env.ENDPOINT_SECRET_ENCRYPTION_KEY;

  if (!isStrongSecretKey(encodedKey, { exactBytes: 32 })) {
    throw new Error(
      "Endpoint secret encryption key must be configured as a 32-byte base64 value"
    );
  }

  return Buffer.from(encodedKey, "base64");
}

function encryptSecret(secret) {
  if (
    typeof secret !== "string" ||
    Buffer.byteLength(secret, "utf8") < 32 ||
    Buffer.byteLength(secret, "utf8") > 4096
  ) {
    throw new Error("Signing secret must be between 32 and 4096 bytes");
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

function decryptSecret(encryptedSecret) {
  if (
    typeof encryptedSecret !== "string" ||
    !encryptedSecretPattern.test(encryptedSecret)
  ) {
    throw new Error("Encrypted signing secret is unavailable");
  }

  const [version, encodedIv, encodedTag, encodedCiphertext] =
    encryptedSecret.split(":");
  if (version !== "v1") {
    throw new Error("Encrypted signing secret is unavailable");
  }

  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      Buffer.from(encodedIv, "base64url")
    );
    decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encodedCiphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Encrypted signing secret could not be decrypted");
  }
}

// Syntax validation only; apply SSRF checks immediately before outbound requests.
function isHttpUrl(value) {
  try {
    const parsedUrl = new URL(value);
    return (
      ["http:", "https:"].includes(parsedUrl.protocol) &&
      parsedUrl.hostname.length > 0 &&
      !parsedUrl.username &&
      !parsedUrl.password
    );
  } catch {
    return false;
  }
}

function hideSensitiveFields(_document, value) {
  delete value.signingSecretEncrypted;
  delete value.activeConfigVersion;
  delete value.__v;
  return value;
}

const webhookEndpointSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    url: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2048,
      validate: {
        validator: isHttpUrl,
        message: "Endpoint URL must be a valid HTTP or HTTPS URL",
      },
    },
    enabled: {
      type: Boolean,
      default: true,
      required: true,
    },
    eventTypes: {
      type: [
        {
          type: String,
          trim: true,
          lowercase: true,
          minlength: 1,
          maxlength: 100,
          match: eventTypePattern,
        },
      ],
      default: [],
      validate: [
        {
          validator: (types) => types.length <= 100,
          message: "An endpoint may subscribe to at most 100 event types",
        },
        {
          validator: (types) => new Set(types).size === types.length,
          message: "Subscribed event types must be unique",
        },
      ],
    },
    signingSecretEncrypted: {
      type: String,
      required: true,
      select: false,
      match: encryptedSecretPattern,
    },
    activeConfigVersion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WebhookEndpointConfig",
      required: true,
      select: false,
    },
    quotaSlot: {
      type: Number,
      required: true,
      min: 0,
      max: 99,
      validate: {
        validator: Number.isInteger,
        message: "Endpoint quota slot must be an integer",
      },
    },
    requestTimeoutMs: {
      type: Number,
      required: true,
      default: 10000,
      min: 1000,
      max: 30000,
      validate: {
        validator: Number.isInteger,
        message: "Request timeout must be a whole number of milliseconds",
      },
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: { transform: hideSensitiveFields },
    toObject: { transform: hideSensitiveFields },
  }
);

webhookEndpointSchema.methods.setSigningSecret = function (secret) {
  this.signingSecretEncrypted = encryptSecret(secret);
};

webhookEndpointSchema.methods.getSigningSecret = function () {
  return decryptSecret(this.signingSecretEncrypted);
};

webhookEndpointSchema.statics.decryptSigningSecret = decryptSecret;

webhookEndpointSchema.index(
  { owner: 1, enabled: 1 },
  { name: "endpoint_owner_enabled" }
);
webhookEndpointSchema.index(
  { enabled: 1, eventTypes: 1 },
  { name: "endpoint_enabled_event_types" }
);
webhookEndpointSchema.index(
  { owner: 1, quotaSlot: 1 },
  {
    unique: true,
    name: "uniq_endpoint_owner_quota_slot",
    partialFilterExpression: { quotaSlot: { $exists: true } },
  }
);

module.exports =
  mongoose.models.WebhookEndpoint ||
  mongoose.model("WebhookEndpoint", webhookEndpointSchema);
