const crypto = require('node:crypto');
const { requireDatabase, transaction, one, dbError } = require('./db');
const { normalizeUsername } = require('./member-auth');

const SESSION_SECONDS = 30 * 24 * 60 * 60;
const WECHAT_TOKEN_PREFIX = 'wx_';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function wechatHash(openid) {
  return hashToken('rongmap:wechat:' + openid);
}

// Recognize existing users with the deterministic identity used by the previous WeChat route.
function memberNameFromOpenid(openid) {
  return 'wx_' + hashToken(openid).slice(0, 20);
}

function bearer(req) {
  const value = String(req.headers?.authorization || '');
  const match = /^Bearer ((?:wx_)?[A-Za-z0-9_-]{43})$/i.exec(value);
  return match?.[1] || '';
}

function identityFromRow(row, wechat) {
  return { spaceId: row.space_id, role: wechat ? 'member' : row.role, channel: wechat ? 'wechat' : 'web',
    user: { id: row.id, name: row.name, ...(wechat ? {} : { username: row.username }) } };
}

const MEMBER_FIELDS = 'SELECT p.id, p.name, p.username, m.space_id, m.role FROM profiles p JOIN space_members m ON m.user_id=p.id';

async function getRequestIdentity(req) {
  const db = requireDatabase();
  const token = bearer(req);
  if (!token) throw dbError('请先登录', 401);
  const row = await one(db, MEMBER_FIELDS + `
    JOIN sessions s ON s.user_id=m.user_id AND s.space_id=m.space_id
    WHERE s.token_hash=$1 AND s.expires_at>now()`, [hashToken(token)]);
  if (!row) throw dbError('登录已失效，请重新登录', 401);
  // The complete token, including its prefix, is covered by the stored hash.
  return identityFromRow(row, token.length === WECHAT_TOKEN_PREFIX.length + 43);
}

function requireAdmin(identity) {
  if (identity.role !== 'admin') throw dbError('仅管理员可执行此操作', 403);
}

async function issueSession(db, member, wechat = false) {
  const token = (wechat ? WECHAT_TOKEN_PREFIX : '') + crypto.randomBytes(32).toString('base64url');
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await db.query('DELETE FROM sessions WHERE expires_at<=now()');
  await db.query('INSERT INTO sessions (token_hash,space_id,user_id,expires_at) VALUES ($1,$2,$3,to_timestamp($4))',
    [hashToken(token), member.space_id, member.id, expires]);
  return { access_token: token, refresh_token: '', expires_at: expires, uid: member.id,
    ...(wechat ? {} : { username: member.username }), name: member.name, spaceId: member.space_id };
}

async function loginWithUsername(value) {
  const username = normalizeUsername(value);
  const db = requireDatabase();
  const member = await one(db, MEMBER_FIELDS + " WHERE p.username=$1 AND p.username !~ '^wx_[a-f0-9]{20}$' ORDER BY m.created_at LIMIT 1", [username]);
  if (!member) throw dbError('该用户名未注册', 401);
  return issueSession(db, member);
}

async function resolveWechatSpace(db) {
  const configured = String(process.env.RONGMAP_WECHAT_SPACE_ID || '').trim();
  const result = await db.query(configured ? 'SELECT id FROM spaces WHERE id=$1' : 'SELECT id FROM spaces LIMIT 2',
    configured ? [configured] : []);
  if (result.rows.length !== 1) throw dbError('小程序共享空间尚未配置', 503);
  return result.rows[0].id;
}

async function loginWithWechat(openid) {
  const fingerprint = wechatHash(openid);
  const username = memberNameFromOpenid(openid);
  return transaction(async (db) => {
    const spaceId = await resolveWechatSpace(db);
    let profile = await one(db, `SELECT id FROM profiles WHERE wechat_hash=$1
      OR (wechat_hash IS NULL AND username=$2)`, [fingerprint, username]);
    if (!profile) {
      const created = await one(db, `INSERT INTO profiles (id,username,name,wechat_hash)
        VALUES ($1,$2,'微信成员',$3) ON CONFLICT DO NOTHING RETURNING id`, [crypto.randomUUID(), username, fingerprint]);
      if (created) {
        await db.query("INSERT INTO space_members (space_id,user_id,role) VALUES ($1,$2,'member')", [spaceId, created.id]);
        profile = created;
      } else {
        // A concurrent first login may already have created this identity.
        profile = await one(db, 'SELECT id FROM profiles WHERE wechat_hash=$1', [fingerprint]);
      }
    }
    const member = profile && await one(db, MEMBER_FIELDS + ' WHERE m.space_id=$1 AND p.id=$2', [spaceId, profile.id]);
    if (!member) throw dbError('此微信账号无法进入共享空间', 403);
    return issueSession(db, member, true);
  });
}

async function revokeSession(req) {
  const token = bearer(req);
  if (token) await requireDatabase().query('DELETE FROM sessions WHERE token_hash=$1', [hashToken(token)]);
}

module.exports = { getRequestIdentity, requireAdmin, loginWithUsername, loginWithWechat, revokeSession, memberNameFromOpenid };
