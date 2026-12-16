const { isStrongSecretKey } = require("../utils/secretKey");

const requiredVariables = [
  "MONGO_URI",
  "JWT_SECRET",
  "CLIENT_URL",
  "ENDPOINT_SECRET_ENCRYPTION_KEY",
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

  if (!isStrongSecretKey(process.env.JWT_SECRET)) {
    throw new Error(
      "JWT_SECRET must be a strong base64-encoded key of at least 32 bytes"
    );
  }

  if (
    !isStrongSecretKey(process.env.ENDPOINT_SECRET_ENCRYPTION_KEY, {
      exactBytes: 32,
    })
  ) {
    throw new Error(
      "ENDPOINT_SECRET_ENCRYPTION_KEY must be a strong base64-encoded 32-byte key"
    );
  }
}

module.exports = {
  validateEnvironment,
};
