
require("dotenv").config();

const mongoose = require("mongoose");

const app = require("./app");
const { connectDB } = require("./config/db");
const { validateEnvironment } = require("./config/env");
const { verifyRequiredIndexes } = require("./config/requiredIndexes");

const {
  startDeliveryWorker,
  stopDeliveryWorker,
} = require("./services/deliveryWorker");

const PORT = process.env.PORT || 5000;

let httpServer = null;
let shuttingDown = false;

async function startServer() {
  try {
    validateEnvironment();

    await connectDB();

    // Verify critical indexes before accepting traffic.
    await verifyRequiredIndexes();

    // Start background delivery processing.
    startDeliveryWorker();

    httpServer = app.listen(PORT, () => {
      console.log(`WebhookOps running at http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Startup failed:", error.message);
    await stopDeliveryWorker().catch(() => {});
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
}

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  console.log(`${signal} received. Shutting down gracefully...`);

  try {
    // Stop polling and wait for the current delivery to finish.
    await stopDeliveryWorker();

    // Stop accepting new HTTP connections.
    if (httpServer) {
      await new Promise((resolve, reject) => {
        httpServer.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }

    // Close MongoDB after worker shutdown.
    await mongoose.disconnect();

    console.log("WebhookOps shut down successfully.");
    process.exit(0);
  } catch (error) {
    console.error("Shutdown failed:", error.message);
    process.exit(1);
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

startServer();
