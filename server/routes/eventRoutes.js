
const express = require("express");
const authenticate = require("../middleware/authenticate");
const eventController = require("../controllers/eventController");

const router = express.Router();

router.post("/", authenticate, eventController.ingest);
router.get("/", authenticate, eventController.list);

module.exports = router;
