const { getRequestIdentity, requireAdmin } = require('../server-session');
const { normalizeUsername } = require('../member-auth');
const { registerMember } = require('../member-registration');
const { sendError, methodNotAllowed } = require('./_response');

// 注册成员：只登记用户名和姓名，注册完成即可直接用用户名登录，不发邮件、不等接受邀请。
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const identity = await getRequestIdentity(req); requireAdmin(identity);
    const username = normalizeUsername(req.body?.username);
    if (/^wx_[a-f0-9]{20}$/.test(username)) { const error = new Error('此用户名保留给微信成员'); error.status = 400; throw error; }
    const name = String(req.body?.name || '').trim() || username;
    if (name.length > 60) { const error = new Error('姓名最多 60 个字符'); error.status = 400; throw error; }
    const { member, created } = await registerMember(identity, username, name);
    return res.status(created ? 201 : 200).json(member);
  } catch (error) {
    if (!error.status || error.status >= 500) {
      // 数据库错误可能携带失败行中的私人字段，日志只保留诊断代码。
      console.error('Member registration incomplete', { code: error.code || 'unknown' });
      return res.status(503).json({ error: '注册暂时未完成，请稍后重试' });
    }
    return sendError(res, error);
  }
};
