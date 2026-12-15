
const dotenv = require("dotenv");

dotenv.config();

const requiredVariables = [
  "MONGO_URI",
  "JWT_SECRET",
  "CLIENT_URL",
];

function validateEnvironment() {
  const missing = requiredVariables.filter(
    (variable) => !process.env[variable]
  );

  if (missing.length > 0) {
    throw new Error(
      `Missing environment variables: ${missing.join(", ")}`
    );
  }

  if (process.env.JWT_SECRET.length < 32) {
    throw new Error(
      "JWT_SECRET must contain at least 32 characters"
    );
  }
}

module.exports = {
  validateEnvironment,
};
