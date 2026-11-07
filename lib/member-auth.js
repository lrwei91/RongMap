const { dbError } = require('./db');
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,39}$/;

function normalizeUsername(value) {
  const username = String(value || '').trim().toLowerCase();
  if (!USERNAME_PATTERN.test(username)) throw dbError('用户名需为 3-40 位小写字母、数字、.、_ 或 -', 400);
  return username;
}

module.exports = { normalizeUsername };
