const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

async function main() {
  const base = new URL(process.argv[2]);
  const write = process.argv.includes('--write-preview');
  if (write && (process.env.PGDATABASE !== 'rongmap_preview' || base.hostname !== '127.0.0.1' || base.port !== '18467')) {
    throw new Error('Write smoke is restricted to the isolated preview service');
  }
  if (base.hostname !== '127.0.0.1' && base.origin !== 'https://map.lrwei91.cn') throw new Error('Unexpected smoke target');
  const db = new Pool({ max: 1 });
  let token;
  async function call(path, expected, { method = 'GET', body, auth = true } = {}) {
    const response = await fetch(new URL(path, base), {
      method, redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { ...(auth && token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    assert.equal(response.status, expected, method + ' ' + path.split('?')[0]);
    return response.json();
  }
  try {
    const { rows: [member] } = await db.query(`SELECT p.username, m.space_id
      FROM profiles p JOIN space_members m ON m.user_id=p.id WHERE m.role='admin' AND p.username !~ '^wx_[a-f0-9]{20}$' LIMIT 1`);
    assert.ok(member, 'Existing administrator available');
    const { rows: [source] } = await db.query(`SELECT count(*) FILTER (WHERE deleted_at IS NULL)::int AS active,
      count(*) FILTER (WHERE deleted_at IS NOT NULL AND deleted_at >= now() - interval '30 days')::int AS trash
      FROM locations WHERE space_id=$1`, [member.space_id]);
    await call('/api/v2/bootstrap', 401, { auth: false });
    await call('/api/v2/session?action=wechat-binding', 404, { method: 'POST', body: {}, auth: false });
    await call('/api/v2/wx-session', 400, { method: 'POST', body: {}, auth: false });
    await call('/api/v2/mp?action=image-content', 410, { auth: false });
    const login = await call('/api/v2/session', 200, { method: 'POST', body: { username: member.username }, auth: false });
    assert.ok(login.access_token);
    token = login.access_token;
    const data = await call('/api/v2/bootstrap', 200);
    assert.equal(data.mode, 'postgres');
    assert.equal(data.currentUser.role, 'admin');
    assert.equal(data.locations.length, source.active);
    assert.equal(data.trash.length, source.trash);
    assert.ok(data.locations.length);
    assert.equal((await call('/api/v2/locations?pageSize=1', 200)).total, source.active);
    assert.equal((await call('/api/v2/mp?action=identity', 200)).uid, login.uid);
    if (write) {
      const title = '迁移验证 ' + crypto.randomUUID();
      const tag = await call('/api/v2/tags', 201, { method: 'POST', body: { name: title.slice(0, 24) } });
      const place = await call('/api/v2/locations', 201, { method: 'POST', body: { name: title, tagIds: [tag.id], latitude: 26.1, longitude: 119.3 } });
      assert.equal(place.tags[0].id, tag.id);
      const query = '?id=' + encodeURIComponent(place.id);
      const updated = await call('/api/v2/locations' + query, 200, { method: 'PUT', body: { name: title + ' 已更新', version: 1 } });
      assert.equal(updated.version, 2);
      await call('/api/v2/locations' + query, 409, { method: 'PUT', body: { name: title, version: 1 } });
      const comment = await call('/api/v2/mp?action=comment', 200, { method: 'POST', body: { locationId: place.id, content: '文字点评验证' } });
      await call('/api/v2/mp?action=like', 200, { method: 'POST', body: { commentId: comment.id, liked: true } });
      const comments = await call('/api/v2/mp?action=comments&locationId=' + encodeURIComponent(place.id), 200);
      assert.deepEqual(comments.likes[comment.id], { count: 1, likedByMe: true });
      assert.ok(!Object.hasOwn(comments.comments[0], 'images'));
      const trip = await call('/api/v2/trips', 201, { method: 'POST', body: { name: title, days: [{ items: [{ locationId: place.id, name: title }] }] } });
      await call('/api/v2/trips?id=' + encodeURIComponent(trip.id), 200, { method: 'DELETE' });
      await call('/api/v2/locations' + query, 200, { method: 'DELETE' });
      await call('/api/v2/trash' + query, 200, { method: 'DELETE' });
      await call('/api/v2/tags?id=' + encodeURIComponent(tag.id), 200, { method: 'DELETE' });

    }
    await call('/api/v2/session', 200, { method: 'DELETE' });
    await call('/api/v2/bootstrap', 401);
    console.log(JSON.stringify({ postgres: true, memberLogin: true, locationRead: true, ...source, wxRoute: true, writePreview: write }));
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error('RongMap smoke failed:', error.code || error.name, error.code === 'ERR_ASSERTION' ? error.message : '');
  process.exitCode = 1;
});
