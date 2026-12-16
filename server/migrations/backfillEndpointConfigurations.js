async function backfillEndpointConfigurations({
  WebhookEndpoint,
  WebhookEndpointConfig,
  Delivery,
  Event,
}) {
  const endpoints = await WebhookEndpoint.find({
    activeConfigVersion: { $exists: false },
  }).select("+signingSecretEncrypted");
  let endpointVersionsCreated = 0;

  for (const endpoint of endpoints) {
    if (!endpoint.signingSecretEncrypted) {
      throw new Error("An endpoint is missing its encrypted signing secret");
    }

    const configVersion = await WebhookEndpointConfig.create({
      endpoint: endpoint._id,
      owner: endpoint.owner,
      url: endpoint.url,
      enabled: endpoint.enabled,
      eventTypes: endpoint.eventTypes,
      requestTimeoutMs: endpoint.requestTimeoutMs,
      signingSecretEncrypted: endpoint.signingSecretEncrypted,
    });
    const result = await WebhookEndpoint.updateOne(
      { _id: endpoint._id, activeConfigVersion: { $exists: false } },
      { $set: { activeConfigVersion: configVersion._id } }
    );

    if (result.matchedCount !== 1) {
      await WebhookEndpointConfig.deleteOne({ _id: configVersion._id });
      continue;
    }
    endpointVersionsCreated += 1;
  }

  const legacyDeliveries = await Delivery.updateMany(
    { endpointConfigVersion: null },
    { $set: { configurationSnapshotState: "legacy_unverified" } }
  );
  const legacyIncompleteEvents = await Event.updateMany(
    {
      $or: [
        { deliveryCreationComplete: false },
        { deliveryCreationComplete: { $exists: false } },
      ],
      deliveryTargets: { $exists: false },
      deliverySnapshotState: { $ne: "captured" },
    },
    { $set: { deliverySnapshotState: "legacy_unverified" } }
  );

  return {
    endpointVersionsCreated,
    legacyDeliveriesMarked: legacyDeliveries.modifiedCount,
    legacyIncompleteEventsMarked: legacyIncompleteEvents.modifiedCount,
  };
}

async function runMigration() {
  const mongoose = require("mongoose");
  const { connectDB } = require("../config/db");
  const WebhookEndpoint = require("../models/WebhookEndpoint");
  const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");
  const Delivery = require("../models/Delivery");
  const Event = require("../models/Event");

  try {
    await connectDB();
    const result = await backfillEndpointConfigurations({
      WebhookEndpoint,
      WebhookEndpointConfig,
      Delivery,
      Event,
    });
    console.log("Endpoint configuration migration complete", result);
  } catch {
    console.error("Endpoint configuration migration failed");
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  runMigration();
}

module.exports = {
  backfillEndpointConfigurations,
};
