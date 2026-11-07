/**
 * 小程序 → 自有域名后端（https://map.lrwei91.cn/api/v2）的统一请求层。
 *
 * 会话令牌只放在小程序本地 storage；每次请求带 Authorization: Bearer。
 * 401 时自动用 wx.login 重新换一次会话并重试一次请求，避免 access_token 过期打断操作。
 * 重登回调由 session.js 注入，避免两个模块循环 require。
 */
const publicConfig = require('./public-config');

const SESSION_KEY = 'rongmap:mp-session:v3';
const TIMEOUT_MS = 15000;

let cachedSession = null;
let reloginHandler = null;
let pendingRelogin = null;

function loadSession() {
  if (cachedSession) return cachedSession;
  try {
    const stored = wx.getStorageSync(SESSION_KEY);
    if (stored && stored.access_token) cachedSession = stored;
  } catch (error) {
    // 存储不可用时按未登录处理。
  }
  return cachedSession;
}

function setSession(value) {
  cachedSession = value || null;
  try {
    if (cachedSession) wx.setStorageSync(SESSION_KEY, cachedSession);
    else wx.removeStorageSync(SESSION_KEY);
  } catch (error) {
    // 内存态仍可用。
  }
  return cachedSession;
}

function clearSession() {
  return setSession(null);
}

function setRelogin(handler) {
  reloginHandler = handler;
}

function buildUrl(route, query) {
  const base = String(publicConfig.apiBase || '').replace(/\/+$/, '');
  let url = base + '/' + String(route || '').replace(/^\/+/, '');
  const pairs = [];
  Object.keys(query || {}).forEach(function (key) {
    const value = query[key];
    if (value === undefined || value === null || value === '') return;
    pairs.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
  });
  if (pairs.length) url += '?' + pairs.join('&');
  return url;
}

function rawRequest(method, route, options) {
  const opts = options || {};
  return new Promise(function (resolve, reject) {
    const header = { 'Content-Type': 'application/json' };
    const session = loadSession();
    if (opts.auth !== false && session && session.access_token) {
      header.Authorization = 'Bearer ' + session.access_token;
    }
    wx.request({
      url: buildUrl(route, opts.query),
      method: method,
      data: opts.data || {},
      header: header,
      timeout: TIMEOUT_MS,
      success: function (res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
          return;
        }
        const body = (res.data && typeof res.data === 'object') ? res.data : {};
        const error = new Error(body.error || ('请求失败（' + res.statusCode + '）'));
        error.status = res.statusCode;
        error.latest = body.latest;
        error.existing = body.existing;
        reject(error);
      },
      fail: function (res) {
        const error = new Error((res && res.errMsg) || '网络连接失败，请检查服务器域名配置');
        error.status = 0;
        reject(error);
      }
    });
  });
}

async function request(method, route, options) {
  const opts = options || {};
  try {
    return await rawRequest(method, route, opts);
  } catch (error) {
    if (error.status !== 401 || opts.auth === false || opts.retry === false || !reloginHandler) throw error;
    if (!pendingRelogin) {
      pendingRelogin = Promise.resolve()
        .then(function () { return reloginHandler(); })
        .then(function () { pendingRelogin = null; }, function (err) { pendingRelogin = null; throw err; });
    }
    await pendingRelogin;
    // 只重试一次；rawRequest 再失败会直接抛出，不会递归。
    return rawRequest(method, route, opts);
  }
}

function get(route, options) { return request('GET', route, options); }
function post(route, data, options) { return request('POST', route, Object.assign({}, options, { data: data })); }
function put(route, data, options) { return request('PUT', route, Object.assign({}, options, { data: data })); }
function del(route, options) { return request('DELETE', route, options); }

module.exports = {
  SESSION_KEY,
  loadSession,
  setSession,
  clearSession,
  setRelogin,
  buildUrl,
  request,
  get,
  post,
  put,
  del
};
