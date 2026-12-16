
const mongoose = require("mongoose");

mongoose.set("autoIndex", false);

const connectionStates = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

async function connectDB() {
  await mongoose.connect(process.env.MONGO_URI);
  console.log("MongoDB connected successfully");
}

function getDatabaseStatus() {
  return connectionStates[mongoose.connection.readyState] || "unknown";
}

module.exports = {
  connectDB,
  getDatabaseStatus,
};
