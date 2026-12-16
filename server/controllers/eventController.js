
const eventIngestionService = require("../services/eventIngestionService");
const Event = require("../models/Event");

async function ingest(req, res) {
  const result = await eventIngestionService.ingestEvent(
    req.user.id,
    req.body,
    req.get("Idempotency-Key")
  );

  res.status(result.duplicate ? 200 : 202).json({
    success: true,
    ...result,
  });
}

async function list(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
  );

  const filter = { owner: req.user.id };

  const [events, total] = await Promise.all([
    Event.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("eventType payload idempotencyKey createdAt updatedAt")
      .lean(),
    Event.countDocuments(filter),
  ]);

  res.json({
    success: true,
    events,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  });
}

module.exports = {
  ingest,
  list,
};
