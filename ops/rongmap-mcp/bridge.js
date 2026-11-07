const http = require('node:http');
const path = require('node:path');
const { createMapTools } = require('./tools');

const MAX_BODY = 16 * 1024;

function createBridge(dispatch) {
  return http.createServer({ requestTimeout: 12_000, headersTimeout: 6_000 }, async (req, res) => {
    function reply(status, payload) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    }
    if (req.method !== 'POST' || req.url !== '/call') return reply(404, { error: '接口不存在' });
    if (req.headers['content-type'] !== 'application/json') return reply(415, { error: '仅接受 JSON' });
    const size = Number(req.headers['content-length']);
    if (!Number.isInteger(size) || size < 1 || size > MAX_BODY) return reply(413, { error: '请求大小无效' });
    const chunks = [];
    try {
      for await (const chunk of req) chunks.push(chunk);
    } catch { return; }
    let request;
    try {
      request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof request?.name !== 'string') throw new Error();
    } catch {
      return reply(400, { error: '请求格式错误' });
    }
    try {
      return reply(200, { data: await dispatch(request.name, request.arguments) });
    } catch (err) {
      if ([400, 403, 404, 409, 503].includes(err.status)) return reply(err.status, { error: err.message });
      console.error('RongMap MCP store failure', { code: err.code });
      return reply(500, { error: '地图数据服务暂不可用' });
    }
  });
}

if (require.main === module) {
  if (Number(process.env.LISTEN_PID) !== process.pid || process.env.LISTEN_FDS !== '1') {
    throw new Error('RongMap MCP bridge requires exactly one systemd socket');
  }
  const root = process.env.RONGMAP_ROOT;
  if (!root || !path.isAbsolute(root)) throw new Error('RONGMAP_ROOT must be absolute');
  const db = require(path.join(root, 'lib/db.js'));
  const store = require(path.join(root, 'lib/shared-store.js'));
  createBridge(createMapTools(db, store)).listen({ fd: 3 });
}

module.exports = { createBridge };
