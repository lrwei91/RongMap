const store = require('../shared-store');
const { transaction } = require('../db');
const { getRequestIdentity } = require('../server-session');
const { sendError, methodNotAllowed } = require('./_response');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const identity = await getRequestIdentity(req);
    const { ids, action, value } = req.body || {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 500) { const error = new Error('请选择1到500个地点'); error.status = 400; throw error; }
    if (action === 'trash') {
      await Promise.all(ids.map((id) => store.softDelete(identity, id)));
    } else if (action === 'tag') {
      if (!value) { const error = new Error('请选择标签'); error.status = 400; throw error; }
      await transaction(async (db) => {
        await store.addLocationTags(identity, ids, [value], db);
        await store.addActivity(identity, 'bulk_updated', `${ids.length} 个地点`, '批量添加标签', db);
      });
    } else { const error = new Error('不支持的批量操作'); error.status = 400; throw error; }
    return res.status(200).json({ success: true, count: ids.length });
  } catch (error) { return sendError(res, error); }
};
