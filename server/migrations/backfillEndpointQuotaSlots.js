const MAX_ENDPOINTS_PER_OWNER = 100;

class EndpointQuotaExceededError extends Error {
  constructor(owners) {
    const affectedOwners = owners
      .map(({ _id, count }) => `${_id}: ${count}`)
      .join(", ");
    super(`Quota migration aborted; owners exceed 100 endpoints: ${affectedOwners}`);
    this.name = "EndpointQuotaExceededError";
    this.owners = owners;
  }
}

function isValidQuotaSlot(slot) {
  return (
    Number.isInteger(slot) && slot >= 0 && slot < MAX_ENDPOINTS_PER_OWNER
  );
}

async function backfillEndpointQuotaSlots({ WebhookEndpoint }) {
  const overQuotaOwners = await WebhookEndpoint.aggregate([
    {
      $group: {
        _id: "$owner",
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: MAX_ENDPOINTS_PER_OWNER } } },
  ]);
  if (overQuotaOwners.length > 0) {
    throw new EndpointQuotaExceededError(overQuotaOwners);
  }

  const owners = await WebhookEndpoint.distinct("owner");
  let quotaSlotsAssigned = 0;
  let quotaSlotsReassigned = 0;

  for (const owner of owners) {
    const endpoints = await WebhookEndpoint.find({ owner })
      .select("_id quotaSlot")
      .sort({ _id: 1 })
      .lean();
    const occupiedSlots = new Set();
    const endpointsNeedingSlots = [];

    for (const endpoint of endpoints) {
      if (
        isValidQuotaSlot(endpoint.quotaSlot) &&
        !occupiedSlots.has(endpoint.quotaSlot)
      ) {
        occupiedSlots.add(endpoint.quotaSlot);
      } else {
        endpointsNeedingSlots.push(endpoint);
      }
    }

    for (const endpoint of endpointsNeedingSlots) {
      let quotaSlot = 0;
      while (occupiedSlots.has(quotaSlot)) quotaSlot += 1;
      if (quotaSlot >= MAX_ENDPOINTS_PER_OWNER) {
        throw new Error("Quota migration could not allocate a unique slot");
      }

      const filter = { _id: endpoint._id, owner };
      if (Object.hasOwn(endpoint, "quotaSlot")) {
        filter.quotaSlot = endpoint.quotaSlot;
      } else {
        filter.quotaSlot = { $exists: false };
      }

      const result = await WebhookEndpoint.updateOne(
        filter,
        { $set: { quotaSlot } },
        { runValidators: true }
      );
      if (result.matchedCount !== 1) {
        throw new Error("An endpoint changed during quota migration; rerun it");
      }

      occupiedSlots.add(quotaSlot);
      if (Object.hasOwn(endpoint, "quotaSlot")) {
        quotaSlotsReassigned += 1;
      } else {
        quotaSlotsAssigned += 1;
      }
    }
  }

  await WebhookEndpoint.collection.createIndex(
    { owner: 1, quotaSlot: 1 },
    {
      unique: true,
      name: "uniq_endpoint_owner_quota_slot",
      partialFilterExpression: { quotaSlot: { $exists: true } },
    }
  );
  return { quotaSlotsAssigned, quotaSlotsReassigned };
}

async function runMigration() {
  const mongoose = require("mongoose");
  mongoose.set("autoIndex", false);
  const { connectDB } = require("../config/db");
  const WebhookEndpoint = require("../models/WebhookEndpoint");

  try {
    await connectDB();
    const result = await backfillEndpointQuotaSlots({ WebhookEndpoint });
    console.log("Endpoint quota migration complete", result);
  } catch (error) {
    if (error instanceof EndpointQuotaExceededError) {
      console.error(error.message);
    } else {
      console.error("Endpoint quota migration failed");
    }
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  runMigration();
}

module.exports = {
  EndpointQuotaExceededError,
  backfillEndpointQuotaSlots,
};
