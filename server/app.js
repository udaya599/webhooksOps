
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { getDatabaseStatus } = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const eventRoutes = require("./routes/eventRoutes");
const webhookEndpointRoutes = require("./routes/webhookEndpointRoutes");
const deliveryRoutes = require("./routes/deliveryRoutes");

const app = express();

// Security headers
app.use(helmet());

// Allow only our frontend
app.use(
  cors({
    origin: process.env.CLIENT_URL,
    credentials: true,
  })
);

// Parse JSON
app.use(express.json({ limit: "1mb" }));

// General API rate limiting
app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 200,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  })
);

// Home route
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Welcome to WebhookOps API",
  });
});

// Health check
app.get("/api/health", (req, res) => {
  const database = getDatabaseStatus();
  const ready = database === "connected";

  res.status(ready ? 200 : 503).json({
    success: ready,
    message: ready ? "API is healthy" : "API is not ready",
    database,
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/endpoints", webhookEndpointRoutes);
app.use("/api/events", eventRoutes);
app.use("/api/deliveries", deliveryRoutes);
// Not found handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

// Central error handler
app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const requestedStatus =
    err.code === 11000
      ? 409
      : err.name === "ValidationError" || err.name === "CastError"
        ? 400
        : err.statusCode || err.status;
  const statusCode =
    Number.isInteger(requestedStatus) &&
    requestedStatus >= 400 &&
    requestedStatus <= 599
      ? requestedStatus
      : 500;
  const messages = {
    400: "Invalid request",
    401: "Authentication required",
    403: "Forbidden",
    404: "API route not found",
    409: "Conflict",
    413: "Request body too large",
    422: "Invalid request",
    429: "Too many requests",
  };

  if (statusCode >= 500) {
    console.error("Request failed", { statusCode, method: req.method });
  }

  res.status(statusCode).json({
    success: false,
    message:
      statusCode < 500
        ? messages[statusCode] || "Request failed"
        : "Internal server error",
  });
});

module.exports = app;
