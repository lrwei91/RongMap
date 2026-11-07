const http = require('./http');

// 只缓存「空间 + 成员」这些非敏感信息；会话令牌由 http.js 单独管理。
const IDENTITY_KEY = 'rongmap:identity:v3';
let memoryIdentity = null;
let pendingLogin = null;

function cachedIdentity() {
  if (memoryIdentity) return memoryIdentity;
  try {
    const stored = wx.getStorageSync(IDENTITY_KEY);
    if (stored && stored.uid) {
      memoryIdentity = stored;
      return memoryIdentity;
    }
  } catch (error) {
    // 存储不可用时退回内存态，不影响本次会话。
  }
  return null;
}

function setIdentity(identity) {
  memoryIdentity = identity;
  try {
    wx.setStorageSync(IDENTITY_KEY, identity);
  } catch (error) {
    // 忽略：内存态仍然可用。
  }
}

function clearIdentity() {
  memoryIdentity = null;
  try {
    wx.removeStorageSync(IDENTITY_KEY);
  } catch (error) {
    // 忽略。
  }
}

/**
 * wx.login 的 code 交给自有域名服务端换 RongMap 会话。
 * 服务端用 AppSecret 调 jscode2session 校验 code，小程序端不接触任何密钥。
 */
function wechatLogin() {
  if (pendingLogin) return pendingLogin;
  pendingLogin = new Promise(function (resolve, reject) {
    wx.login({
      success: function (res) {
        if (!res.code) {
          reject(new Error('未取得微信登录凭证，请重试'));
          return;
        }
        http.post('wx-session', { code: res.code }, { auth: false }).then(function (data) {
          http.setSession(data);
          clearIdentity();
          resolve(data);
        }, reject);
      },
      fail: function () {
        reject(new Error('微信登录失败，请重试'));
      }
    });
  }).finally(function () { pendingLogin = null; });
  return pendingLogin;
}

async function currentSession() {
  return http.loadSession();
}

/** 已登录则返回 { uid, space, member }；无本地会话返回 null。 */
async function loadIdentity() {
  const session = await currentSession();
  if (!session) return null;
  const stored = cachedIdentity();
  if (stored && stored.uid === session.uid) return stored;
  const data = await http.get('mp', { query: { action: 'identity' } });
  const identity = { uid: data.uid, space: data.space, member: data.member };
  setIdentity(identity);
  return identity;
}

async function ensureIdentity() {
  if (!http.loadSession()) await wechatLogin();
  return loadIdentity();
}

// access_token 过期（401）时由 http.js 自动重新走一次微信登录。
http.setRelogin(wechatLogin);

module.exports = {
  wechatLogin,
  currentSession,
  loadIdentity,
  ensureIdentity,
  setIdentity,
  clearIdentity
};
