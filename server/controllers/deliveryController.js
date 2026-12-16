
const mongoose = require("mongoose");
const Delivery = require("../models/Delivery");
const Event = require("../models/Event");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const WebhookEndpointConfig = require("../models/WebhookEndpointConfig");
async function list(req, res) {
  const page = Math.max(
    1,
    Number.parseInt(req.query.page, 10) || 1
  );

  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
  );

  const ownerId = new mongoose.Types.ObjectId(req.user.id);

  const result = await Delivery.aggregate([
    {
      $lookup: {
        from: "events",
        localField: "event",
        foreignField: "_id",
        as: "event",
      },
    },
    { $unwind: "$event" },
    {
      $match: {
        "event.owner": ownerId,
      },
    },
    {
      $lookup: {
        from: "webhookendpoints",
        localField: "endpoint",
        foreignField: "_id",
        as: "endpoint",
      },
    },
    { $unwind: "$endpoint" },
    {
      $match: {
        "endpoint.owner": ownerId,
      },
    },
    {
      $facet: {
        deliveries: [
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              status: 1,
              attemptCount: 1,
              responseStatus: 1,
              errorCode: 1,
              nextAttemptAt: 1,
              createdAt: 1,
              updatedAt: 1,
              "event.eventType": 1,
              "event.idempotencyKey": 1,
              "event.createdAt": 1,
              "endpoint.url": 1,
              "endpoint.enabled": 1,
            },
          },
        ],
        counts: [
          {
            $group: {
              _id: "$status",
              count: { $sum: 1 },
            },
          },
        ],
        total: [
          { $count: "count" },
        ],
      },
    },
  ]);

  const data = result[0] || {};

  const counts = {
    pending: 0,
    processing: 0,
    delivered: 0,
    failed: 0,
    dead_letter: 0,
  };

  for (const item of data.counts || []) {
    counts[item._id] = item.count;
  }

  const total = data.total?.[0]?.count || 0;

  res.json({
    success: true,
    deliveries: data.deliveries || [],
    counts,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  });
}
async function replay(req, res) {
  const { id } = req.params;

  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({
      success: false,
      message: "Invalid delivery ID",
    });
  }

  const ownerId = new mongoose.Types.ObjectId(req.user.id);

  const delivery = await Delivery.findById(id);

  if (!delivery) {
    return res.status(404).json({
      success: false,
      message: "Delivery not found",
    });
  }

  const [event, endpoint, config] = await Promise.all([
  Event.findOne({
    _id: delivery.event,
    owner: ownerId,
  }),
  WebhookEndpoint.findOne({
    _id: delivery.endpoint,
    owner: ownerId,
  }),
  WebhookEndpointConfig.findOne({
    _id: delivery.endpointConfigVersion,
    endpoint: delivery.endpoint,
    owner: ownerId,
  }),
]);

  if (!event || !endpoint) {
    return res.status(404).json({
      success: false,
      message: "Delivery not found",
    });
  }

  if (
    delivery.configurationSnapshotState !== "captured" ||
    !delivery.endpointConfigVersion ||
    !config
  ) {
    return res.status(409).json({
      success: false,
      message: "Delivery configuration cannot be verified for replay",
    });
  }

  if (!endpoint.enabled || !config.enabled) {
    return res.status(409).json({
      success: false,
      message: "Enable the webhook endpoint before replaying",
    });
  }

  const updatedDelivery = await Delivery.findOneAndUpdate(
    {
      _id: delivery._id,
      status: { $in: ["failed", "dead_letter"] },
      configurationSnapshotState: "captured",
      endpointConfigVersion: delivery.endpointConfigVersion,
      leaseOwner: null,
      leaseExpiresAt: null,
    },
    {
      $set: {
        status: "pending",
        attemptCount: 0,
        nextAttemptAt: new Date(),
        responseStatus: null,
        errorCode: null,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  if (!updatedDelivery) {
    return res.status(409).json({
      success: false,
      message: "Delivery is not eligible for replay",
    });
  }

  return res.json({
    success: true,
    message: "Delivery queued for replay",
    delivery: updatedDelivery,
  });
}
module.exports = {
  list,
  replay,
};
