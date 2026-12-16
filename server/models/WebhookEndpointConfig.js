const mongoose = require("mongoose");
const WebhookEndpoint = require("./WebhookEndpoint");

const encryptedSecretPattern =
  /^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]+$/;
const eventTypePattern = /^[a-z0-9][a-z0-9_.-]*$/;

function hideSensitiveFields(_document, value) {
  delete value.signingSecretEncrypted;
  delete value.__v;
  return value;
}

const endpointConfigSchema = new mongoose.Schema(
  {
    endpoint: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WebhookEndpoint",
      required: true,
      immutable: true,
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },
    url: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2048,
      immutable: true,
    },
    enabled: {
      type: Boolean,
      required: true,
      immutable: true,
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
      required: true,
      immutable: true,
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
    requestTimeoutMs: {
      type: Number,
      required: true,
      min: 1000,
      max: 30000,
      validate: {
        validator: Number.isInteger,
        message: "Request timeout must be a whole number of milliseconds",
      },
      immutable: true,
    },
    signingSecretEncrypted: {
      type: String,
      required: true,
      select: false,
      match: encryptedSecretPattern,
      immutable: true,
    },
  },
  {
    timestamps: true,
    toJSON: { transform: hideSensitiveFields },
    toObject: { transform: hideSensitiveFields },
  }
);

endpointConfigSchema.methods.getSigningSecret = function () {
  return WebhookEndpoint.decryptSigningSecret(this.signingSecretEncrypted);
};

endpointConfigSchema.index(
  { endpoint: 1, createdAt: 1 },
  { name: "endpoint_config_history" }
);

module.exports =
  mongoose.models.WebhookEndpointConfig ||
  mongoose.model("WebhookEndpointConfig", endpointConfigSchema);
