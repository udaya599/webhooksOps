require("dotenv").config();
const app = require("./app");
const connectDB = require("./config/db");
const { validateEnvironment } = require("./config/env");

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    // Validate configuration
    validateEnvironment();

    // Connect to database
    await connectDB();

    // Start application
    app.listen(PORT, () => {
      console.log(
        `WebhookOps running at http://localhost:${PORT}`
      );
    });
  } catch (error) {
    console.error("Startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
