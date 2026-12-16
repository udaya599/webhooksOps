
const express = require("express");
const authenticate = require("../middleware/authenticate");
const deliveryController = require("../controllers/deliveryController");

const router = express.Router();

router.get("/", authenticate, deliveryController.list);
router.post("/:id/replay", authenticate, deliveryController.replay);
module.exports = router;
