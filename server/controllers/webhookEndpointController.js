const endpointService = require("../services/webhookEndpointService");

async function create(req, res) {
  const endpoint = await endpointService.createEndpoint(req.user.id, req.body);
  res.status(201).json({ success: true, endpoint });
}

async function list(req, res) {
  const endpoints = await endpointService.listEndpoints(req.user.id);
  res.status(200).json({ success: true, endpoints });
}

async function get(req, res) {
  const endpoint = await endpointService.getEndpoint(
    req.user.id,
    req.params.id
  );
  res.status(200).json({ success: true, endpoint });
}

async function update(req, res) {
  const endpoint = await endpointService.updateEndpoint(
    req.user.id,
    req.params.id,
    req.body
  );
  res.status(200).json({ success: true, endpoint });
}

async function enable(req, res) {
  endpointService.validateEmptyBody(req.body);
  const endpoint = await endpointService.setEndpointEnabled(
    req.user.id,
    req.params.id,
    true
  );
  res.status(200).json({ success: true, endpoint });
}

async function disable(req, res) {
  endpointService.validateEmptyBody(req.body);
  const endpoint = await endpointService.setEndpointEnabled(
    req.user.id,
    req.params.id,
    false
  );
  res.status(200).json({ success: true, endpoint });
}

async function remove(req, res) {
  await endpointService.deleteEndpoint(req.user.id, req.params.id);
  res.status(200).json({ success: true });
}

module.exports = {
  create,
  disable,
  enable,
  get,
  list,
  remove,
  update,
};
