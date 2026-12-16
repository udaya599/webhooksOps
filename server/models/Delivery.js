const mongoose = require("mongoose");

const deliveryStatuses = [
  "pending",
  "processing",
  "delivered",
  "failed",
  "dead_letter",
];
const deliveryErrorCodes = [
  "timeout",
  "network_error",
  "http_error",
  "invalid_response",
  "worker_error",
];

function hideInternalFields(_document, value) {
  delete value.__v;
  return value;
}

const deliverySchema = new mongoose.Schema(
  {
    event: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
      required: true,
    },
    endpoint: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WebhookEndpoint",
      required: true,
    },
    endpointConfigVersion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WebhookEndpointConfig",
      required: true,
    },
    configurationSnapshotState: {
      type: String,
      required: true,
      enum: ["captured", "legacy_unverified"],
    },
    status: {
      type: String,
      required: true,
      enum: deliveryStatuses,
      default: "pending",
    },
    attemptCount: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: 1000,
      validate: {
        validator: Number.isInteger,
        message: "Attempt count must be a whole number",
      },
    },
    nextAttemptAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    responseStatus: {
      type: Number,
      min: 100,
      max: 599,
      validate: {
        validator: (status) => status == null || Number.isInteger(status),
        message: "Response status must be a whole number",
      },
      default: null,
    },
    errorCode: {
      type: String,
      enum: deliveryErrorCodes,
      default: null,
    },
    leaseOwner: {
      type: String,
      trim: true,
      maxlength: 128,
      match: /^[A-Za-z0-9._:-]+$/,
      default: null,
    },
    leaseExpiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: { transform: hideInternalFields },
    toObject: { transform: hideInternalFields },
  }
);

deliverySchema.pre("validate", function () {
  const hasLeaseOwner = Boolean(this.leaseOwner);
  const hasLeaseExpiry = this.leaseExpiresAt != null;

  if (this.status === "processing") {
    if (!hasLeaseOwner) {
      this.invalidate("leaseOwner", "Processing deliveries require a lease owner");
    }
    if (!hasLeaseExpiry) {
      this.invalidate(
        "leaseExpiresAt",
        "Processing deliveries require a lease expiry"
      );
    }
  } else if (hasLeaseOwner || hasLeaseExpiry) {
    this.invalidate(
      "leaseOwner",
      "Only processing deliveries may hold a worker lease"
    );
    this.invalidate(
      "leaseExpiresAt",
      "Only processing deliveries may hold a worker lease"
    );
  }
});

deliverySchema.index(
  { event: 1, endpoint: 1 },
  { unique: true, name: "uniq_deliveries_event_endpoint" }
);
deliverySchema.index(
  { nextAttemptAt: 1, createdAt: 1 },
  {
    name: "deliveries_pending_due",
    partialFilterExpression: { status: "pending" },
  }
);
deliverySchema.index(
  { leaseExpiresAt: 1 },
  {
    name: "deliveries_expired_leases",
    partialFilterExpression: { status: "processing" },
  }
);

deliverySchema.statics.getAutoSendFilter = function () {
  return {
    status: "pending",
    configurationSnapshotState: "captured",
    endpointConfigVersion: { $type: "objectId" },
  };
};

module.exports =
  mongoose.models.Delivery || mongoose.model("Delivery", deliverySchema);
