const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { isStrongSecretKey } = require("../utils/secretKey");
const User = require("../models/User");
const ApiError = require("../utils/ApiError");

const JWT_ISSUER = "webhookops-api";
const JWT_EXPIRES_IN = "1h";
const bcryptCost = 12;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const dummyPasswordHash = bcrypt.hash(
  crypto.randomBytes(32).toString("hex"),
  bcryptCost
);

function validateCredentials(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.getPrototypeOf(body) !== Object.prototype ||
    Object.keys(body).some((key) => !["email", "password"].includes(key))
  ) {
    throw new ApiError(400);
  }

  if (typeof body.email !== "string" || typeof body.password !== "string") {
    throw new ApiError(400);
  }

  const email = body.email.trim().toLowerCase();
  const passwordBytes = Buffer.byteLength(body.password, "utf8");

  if (
    email.length > 254 ||
    !emailPattern.test(email) ||
    passwordBytes < 8 ||
    passwordBytes > 72
  ) {
    throw new ApiError(400);
  }

  return { email, password: body.password };
}

function getJwtSecret() {
  if (
    !isStrongSecretKey(process.env.JWT_SECRET)
  ) {
    throw new ApiError(500);
  }

  return process.env.JWT_SECRET;
}

function createAuthResponse(user) {
  const id = user._id.toString();
  const token = jwt.sign(
    {},
    getJwtSecret(),
    {
      algorithm: "HS256",
      expiresIn: JWT_EXPIRES_IN,
      issuer: JWT_ISSUER,
      subject: id,
    }
  );

  return {
    token,
    user: {
      id,
      email: user.email,
      role: user.role,
    },
  };
}

async function register(body) {
  const { email, password } = validateCredentials(body);
  const user = new User({
    email,
    passwordHash: await bcrypt.hash(password, bcryptCost),
  });

  try {
    await user.save();
  } catch (error) {
    if (error?.code === 11000) {
      throw new ApiError(409);
    }
    throw error;
  }

  return createAuthResponse(user);
}

async function login(body) {
  const { email, password } = validateCredentials(body);
  const user = await User.findOne({ email }).select("+passwordHash");
  const hasPasswordHash = typeof user?.passwordHash === "string";
  const passwordHash = hasPasswordHash
    ? user.passwordHash
    : await dummyPasswordHash;
  const passwordMatches = await bcrypt.compare(password, passwordHash);

  if (!user || !hasPasswordHash || !passwordMatches) {
    throw new ApiError(401);
  }

  return createAuthResponse(user);
}

module.exports = {
  login,
  register,
};
