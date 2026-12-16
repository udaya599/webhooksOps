const express = require("express");
const authenticate = require("../middleware/authenticate");
const endpointController = require("../controllers/webhookEndpointController");

const router = express.Router();

router.use(authenticate);
router.get("/", endpointController.list);
router.post("/", endpointController.create);
router.get("/:id", endpointController.get);
router.patch("/:id", endpointController.update);
router.patch("/:id/enable", endpointController.enable);
router.patch("/:id/disable", endpointController.disable);
router.delete("/:id", endpointController.remove);

module.exports = router;
