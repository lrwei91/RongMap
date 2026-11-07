const sharedStore = require('../lib/shared-store');
const { getRequestIdentity } = require('../lib/server-session');

// 已废弃的 v1 地点接口，仅保留到 v2 共享存储的转发，供旧客户端过渡。
// 旧的 KV / 本地 JSON 读写分支已移除，未配置 PostgreSQL 时直接返回 503。
module.exports = async function handler(req, res) {
  try {
    res.setHeader('Deprecation', 'true');
    res.setHeader('Sunset', 'Wed, 30 Sep 2026 00:00:00 GMT');
    res.setHeader('Link', '</api/v2/locations>; rel="successor-version"');

    const identity = await getRequestIdentity(req);
    if (req.method === 'GET') return res.status(200).json((await sharedStore.bootstrap(identity)).locations);
    if (req.method === 'POST') return res.status(200).json(await sharedStore.createLocation(identity, req.body || {}));
    if (req.method === 'PUT') return res.status(200).json(await sharedStore.updateLocation(identity, req.query.id, req.body || {}));
    if (req.method === 'DELETE') { await sharedStore.softDelete(identity, req.query.id); return res.status(200).json({ success: true }); }
    return res.status(405).json({ error: '方法不允许' });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('Legacy locations API error', { status, code: err.code || 'unknown' });
    return res.status(status).json({ error: status >= 500 ? '服务器暂时不可用' : err.message });
  }
};
