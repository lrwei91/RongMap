const store = require('../shared-store');
const { getRequestIdentity } = require('../server-session');
const { sendError, methodNotAllowed } = require('./_response');

module.exports = async function handler(req, res) {
  try {
    const identity = await getRequestIdentity(req);
    if (req.method === 'GET') return res.status(200).json(await store.listLocationPage(identity, req.query || {}));
    if (req.method === 'POST') return res.status(201).json(await store.createLocation(identity, req.body || {}));
    if (req.method === 'PUT') return res.status(200).json(await store.updateLocation(identity, req.query.id, req.body || {}));
    if (req.method === 'DELETE') return res.status(200).json(await store.softDelete(identity, req.query.id));
    return methodNotAllowed(res, ['GET', 'POST', 'PUT', 'DELETE']);
  } catch (error) { return sendError(res, error); }
};
