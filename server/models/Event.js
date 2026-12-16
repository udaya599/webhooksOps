const crypto = require("crypto");
const mongoose = require("mongoose");

const MAX_PAYLOAD_BYTES = 256 * 1024;
const MAX_PAYLOAD_DEPTH = 32;
const eventTypePattern = /^[a-z0-9][a-z0-9_.-]*$/;
const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

function isJsonValue(value, seen = new WeakSet(), depth = 0) {
  if (depth > MAX_PAYLOAD_DEPTH) {
    return false;
  }

  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return true;
  }

  if (typeof value === "number") {
    return Number.isFinite(value);
  }

  if (typeof value !== "object" || seen.has(value)) {
    return false;
  }

  if (Array.isArray(value)) {
    seen.add(value);
    let valid = true;
    for (let index = 0; index < value.length; index += 1) {
      if (
        !Object.hasOwn(value, index) ||
        !isJsonValue(value[index], seen, depth + 1)
      ) {
        valid = false;
        break;
      }
    }
    seen.delete(value);
    return valid;
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return false;
  }

  seen.add(value);
  const valid = Object.values(value).every((item) =>
    isJsonValue(item, seen, depth + 1)
  );
  seen.delete(value);
  return valid;
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }

  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function isValidPayload(value) {
  if (!isJsonValue(value)) {
    return false;
  }

  return Buffer.byteLength(canonicalize(value), "utf8") <= MAX_PAYLOAD_BYTES;
}

function hideInternalFields(_document, value) {
  delete value.__v;
  delete value.deliveryEndpointIds;
  delete value.deliveryTargets;
  delete value.deliveryCreationComplete;
  delete value.deliverySnapshotState;
  return value;
}

const deliveryTargetSchema = new mongoose.Schema(
  {
    endpoint: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WebhookEndpoint",
      required: true,
    },
    configVersion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WebhookEndpointConfig",
      required: true,
    },
  },
  { _id: false }
);

const eventSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 100,
      match: eventTypePattern,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
      validate: {
        validator: isValidPayload,
        message: `Payload must be JSON data no larger than ${MAX_PAYLOAD_BYTES} bytes`,
      },
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 200,
      match: idempotencyKeyPattern,
    },
    payloadHash: {
      type: String,
      required: true,
      immutable: true,
      match: /^[a-f0-9]{64}$/,
    },
    deliveryEndpointIds: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "WebhookEndpoint",
        },
      ],
      default: [],
      select: false,
    },
    deliveryTargets: {
      type: [deliveryTargetSchema],
      required: true,
      select: false,
    },
    deliveryCreationComplete: {
      type: Boolean,
      required: true,
      default: false,
      select: false,
    },
    deliverySnapshotState: {
      type: String,
      required: true,
      enum: ["captured", "legacy_unverified"],
      select: false,
    },
  },
  {
    timestamps: true,
    toJSON: { transform: hideInternalFields },
    toObject: { transform: hideInternalFields },
  }
);

eventSchema.pre("validate", function () {
  if (isValidPayload(this.payload)) {
    this.payloadHash = crypto
      .createHash("sha256")
      .update(canonicalize(this.payload))
      .digest("hex");
  }
});

eventSchema.index(
  { owner: 1, idempotencyKey: 1 },
  { unique: true, name: "uniq_events_owner_idempotency" }
);

module.exports = mongoose.models.Event || mongoose.model("Event", eventSchema);
