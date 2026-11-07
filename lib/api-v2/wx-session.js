const { loginWithWechat, memberNameFromOpenid } = require('../server-session');
const { dbError } = require('../db');
const { sendError, methodNotAllowed } = require('./_response');

function createHandler(exchange = exchangeCode, login = loginWithWechat) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
    try {
      const code = String(req.body?.code || '').trim();
      if (!code || code.length > 256) throw dbError('缺少登录凭证', 400);
      const openid = await exchange(code);
      return res.status(200).json(await login(openid));
    } catch (error) {
      return sendError(res, error);
    }
  };
}

async function exchangeCode(code) {
  const appid = String(process.env.WECHAT_APPID || '').trim();
  const secret = String(process.env.WECHAT_APPSECRET || '').trim();
  if (!appid || !secret) throw dbError('小程序登录尚未配置', 503);
  const query = new URLSearchParams({ appid, secret, js_code: code, grant_type: 'authorization_code' });
  let result;
  try {
    const response = await fetch('https://api.weixin.qq.com/sns/jscode2session?' + query, {
      signal: AbortSignal.timeout(8000), redirect: 'error'
    });
    if (!response.ok) throw new Error('Upstream HTTP error');
    result = await response.json();
  } catch {
    throw dbError('微信登录服务暂时不可用', 502);
  }
  if (!result?.openid || result.errcode) throw dbError('微信登录失败，请重试', 401);
  return result.openid;
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.memberNameFromOpenid = memberNameFromOpenid;
