const jwt = require("jsonwebtoken");
const { isStrongSecretKey } = require("../utils/secretKey");
const ApiError = require("../utils/ApiError");

const JWT_ISSUER = "webhookops-api";

function authenticate(req, res, next) {
  const authorization = req.get("authorization") || "";
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);

  if (!match || !isStrongSecretKey(process.env.JWT_SECRET)) {
    return next(new ApiError(401));
  }

  try {
    const payload = jwt.verify(match[1], process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
    });

    if (typeof payload.sub !== "string" || !/^[a-f\d]{24}$/i.test(payload.sub)) {
      return next(new ApiError(401));
    }

    req.user = { id: payload.sub };
    return next();
  } catch {
    return next(new ApiError(401));
  }
}

module.exports = authenticate;
