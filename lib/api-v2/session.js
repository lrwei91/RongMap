const { loginWithUsername, revokeSession } = require('../server-session');
const { dbError } = require('../db');
const { sendError, methodNotAllowed } = require('./_response');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'DELETE') {
      await revokeSession(req);
      return res.status(200).json({ success: true });
    }
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST', 'DELETE']);
    if (req.query?.action) throw dbError('接口不存在', 404);
    const username = String(req.body?.username || '').trim();
    if (!username) throw dbError('请输入用户名', 400);
    return res.status(200).json(await loginWithUsername(username));
  } catch (error) {
    return sendError(res, error);
  }
};
