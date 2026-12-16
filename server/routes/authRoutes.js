const express = require("express");
const { rateLimit } = require("express-rate-limit");
const authController = require("../controllers/authController");

const router = express.Router();

router.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        message: "Too many requests",
      });
    },
  })
);

router.post("/register", authController.register);
router.post("/login", authController.login);

module.exports = router;
