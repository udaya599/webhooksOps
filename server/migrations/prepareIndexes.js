require("dotenv").config();
require("dns").setServers(["8.8.8.8"]);
async function prepareIndexes({
  User,
  WebhookEndpoint,
  Event,
  Delivery,
  WebhookEndpointConfig,
}) {
  await User.createIndexes();
  await WebhookEndpoint.createIndexes();
  await Event.createIndexes();
  await Delivery.createIndexes();
  await WebhookEndpointConfig.createIndexes();
}

async function runMigration() {
  const mongoose = require("mongoose");
  const { connectDB } = require("../config/db");

  const User = require("../models/User");
  const WebhookEndpoint = require("../models/WebhookEndpoint");
  const Event = require("../models/Event");
  const Delivery = require("../models/Delivery");
  const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");

  try {
    await connectDB();

    await prepareIndexes({
      User,
      WebhookEndpoint,
      Event,
      Delivery,
      WebhookEndpointConfig,
    });

    console.log("Database indexes prepared successfully");
  }  catch (error) {
  console.error("Index preparation failed:", error);
  process.exitCode = 1;
}
   
   finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  runMigration();
}

module.exports = { prepareIndexes };
