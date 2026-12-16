const mongoose = require("mongoose");

const bcryptHashPattern = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

function hideSensitiveFields(_document, value) {
  delete value.passwordHash;
  delete value.__v;
  return value;
}

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
      match: bcryptHashPattern,
    },
    role: {
      type: String,
      required: true,
      enum: ["user", "admin"],
      default: "user",
    },
  },
  {
    timestamps: true,
    toJSON: { transform: hideSensitiveFields },
    toObject: { transform: hideSensitiveFields },
  }
);

userSchema.index({ email: 1 }, { unique: true, name: "uniq_users_email" });

module.exports =
  mongoose.models.User || mongoose.model("User", userSchema);
