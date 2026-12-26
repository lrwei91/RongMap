const handlers = {
  bootstrap: require('../../lib/api-v2/bootstrap'),
  bulk: require('../../lib/api-v2/bulk'),
  discovery: require('../../lib/api-v2/discovery'),
  'import-commit': require('../../lib/api-v2/import-commit'),
  'import-preview': require('../../lib/api-v2/import-preview'),
  locations: require('../../lib/api-v2/locations'),
  recommendations: require('../../lib/api-v2/recommendations'),
  'mp': require('../../lib/api-v2/mp'),
  members: require('../../lib/api-v2/members'),
  'public-share': require('../../lib/api-v2/public-share'),
  'roadbook-ai': require('../../lib/api-v2/roadbook-ai'),
  roadbook: require('../../lib/api-v2/roadbook'),
  session: require('../../lib/api-v2/session'),
  'share-links': require('../../lib/api-v2/share-links'),
  tags: require('../../lib/api-v2/tags'),
  trips: require('../../lib/api-v2/trips'),
  'travel-guide': require('../../lib/api-v2/travel-guide'),
  trash: require('../../lib/api-v2/trash'),
  'wx-session': require('../../lib/api-v2/wx-session')
};

module.exports = async function handler(req, res) {
  const route = String(req.query?.route || '');
  const routeHandler = handlers[route];
  if (!routeHandler) return res.status(404).json({ error: '接口不存在' });
  return routeHandler(req, res);
};

module.exports.handlers = handlers;
