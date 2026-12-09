import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pg = new PGlite();
let db, store, sessions;
const admin = { spaceId: 'one', role: 'admin', user: { id: 'alice', name: '管理员' } };
const outsider = { spaceId: 'two', role: 'member', user: { id: 'bob', name: '另一空间' } };

beforeAll(async () => {
  await pg.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  db = require('./db');
  store = require('./shared-store');
  sessions = require('./server-session');
  await pg.exec(`
    INSERT INTO spaces (id,name) VALUES ('one','地图'),('two','其他空间');
    INSERT INTO profiles (id,username,name) VALUES ('alice','alice','管理员'),('bob','bobby','另一空间');
    INSERT INTO space_members (space_id,user_id,role) VALUES ('one','alice','admin'),('two','bob','member');
    INSERT INTO tags (id,space_id,name) VALUES ('t1','one','美食'),('t2','two','其他');
  `);
});
afterAll(() => pg.close());

describe('PostgreSQL RongMap', () => {
  it('keeps location tags atomic and never reveals another space on update', async () => {
    await db.withDatabase(pg, async () => {
      const input = { name: '公园', latitude: 26, longitude: 119, tagIds: ['t1'] };
      const place = await store.createLocation(admin, input);
      expect((await store.bootstrap(admin)).locations[0]).toMatchObject({ id: place.id, tags: [{ id: 't1' }] });
      await expect(store.updateLocation(outsider, place.id, { ...input, version: 1 })).rejects.toMatchObject({ status: 404 });
      await expect(store.updateLocation(admin, place.id, { ...input, version: 1, name: '错误改名', tagIds: ['t2'] })).rejects.toMatchObject({ status: 400 });
      expect((await store.bootstrap(admin)).locations[0]).toMatchObject({ name: '公园', version: 1 });
      const updated = await store.updateLocation(admin, place.id, { ...input, tagIds: undefined, version: 1, name: '新公园' });
      expect(updated.version).toBe(2);
      await expect(store.updateLocation(admin, place.id, { ...input, version: 1 })).rejects.toMatchObject({ status: 409, latest: { version: 2 } });
      expect((await store.bootstrap(outsider)).locations).toEqual([]);
    });
  });

  it('paginates active places in one space, preserves tags and reports totals past the last page', async () => {
    await db.withDatabase(pg, async () => {
      await pg.exec("INSERT INTO spaces (id,name) VALUES ('paging','分页测试')");
      const scope = { ...admin, spaceId: 'paging' };
      await pg.exec("INSERT INTO tags (id,space_id,name) VALUES ('pt','paging','标签')");
      await store.createLocation(scope, { name: '甲', tagIds: ['pt'] });
      await store.createLocation(scope, { name: '乙' });
      const expected = await store.listActiveLocations(scope);
      expect(expected).toHaveLength(2);
      expect(await store.listRecentLocationPage(scope, 1, 1)).toEqual({
        page: 1, pageSize: 1, items: expected.slice(0, 1), total: expected.length
      });
      expect(await store.listRecentLocationPage(scope, 9000, 200)).toMatchObject({ items: [], total: expected.length });
      expect((await store.listRecentLocationPage(scope, 2, 1)).items).toEqual(expected.slice(1));
      expect(await store.listRecentLocationPage(outsider, 1, 200)).toMatchObject({ items: [], total: 0 });
    });
  });

  it('rejects a valid token after its membership is removed', async () => {
    await db.withDatabase(pg, async () => {
      const { access_token } = await sessions.loginWithUsername('bobby');
      const request = { headers: { authorization: 'Bearer ' + access_token } };
      expect(await sessions.getRequestIdentity(request)).toMatchObject({ spaceId: 'two', user: { id: 'bob' } });
      await pg.query("DELETE FROM space_members WHERE user_id='bob'");
      await expect(sessions.getRequestIdentity(request)).rejects.toMatchObject({ status: 401 });
    });
  });

  it('enrolls an unbound WeChat user once as an ordinary member who can edit places', async () => {
    vi.stubEnv('RONGMAP_WECHAT_SPACE_ID', 'one');
    try {
      await db.withDatabase(pg, async () => {
        const login = await sessions.loginWithWechat('new-openid');
        expect((await sessions.loginWithWechat('new-openid')).uid).toBe(login.uid);
        const identity = await sessions.getRequestIdentity({ headers: { authorization: 'Bearer ' + login.access_token } });
        expect(identity).toMatchObject({ spaceId: 'one', role: 'member' });
        expect(() => sessions.requireAdmin(identity)).toThrow('仅管理员');
        expect(await store.createLocation(identity, { name: '微信成员新增地点' })).toMatchObject({ createdBy: login.uid });
        await pg.query('DELETE FROM space_members WHERE user_id=$1', [login.uid]);
        await expect(sessions.loginWithWechat('new-openid')).rejects.toMatchObject({ status: 403 });
      });
    } finally { vi.unstubAllEnvs(); }
  });

  it('keeps a previously linked admin ordinary in WeChat and does not disclose web login names', async () => {
    const { createHash } = await import('node:crypto');
    const fingerprint = createHash('sha256').update('rongmap:wechat:admin-openid').digest('hex');
    await pg.query("UPDATE profiles SET wechat_hash=$1 WHERE id='alice'", [fingerprint]);
    vi.stubEnv('RONGMAP_WECHAT_SPACE_ID', 'one');
    try {
      await db.withDatabase(pg, async () => {
        const login = await sessions.loginWithWechat('admin-openid');
        expect(login.uid).toBe('alice');
        expect(login).not.toHaveProperty('username');
        const identity = await sessions.getRequestIdentity({ headers: { authorization: 'Bearer ' + login.access_token } });
        expect(identity.role).toBe('member');
        const payload = await store.bootstrap(identity);
        expect(payload.currentUser).not.toHaveProperty('username');
        expect(payload.members.every((member) => !Object.hasOwn(member, 'username'))).toBe(true);
        const web = await sessions.loginWithUsername('alice');
        expect((await sessions.getRequestIdentity({ headers: { authorization: 'Bearer ' + web.access_token } })).role).toBe('admin');
      });
    } finally { vi.unstubAllEnvs(); }
  });

  it('saves a whole itinerary and refuses a stale version without modifying days', async () => {
    await db.withDatabase(pg, async () => {
      const trip = await store.saveTrip(admin, null, {
        name: '周末', startDate: '2026-11-08', days: [{ items: [{ name: '西湖', startTime: '09:00' }] }]
      });
      expect(trip).toMatchObject({ version: 1, days: [{ date: '2026-11-08', items: [{ name: '西湖', startTime: '09:00' }] }] });
      const edited = await store.saveTrip(admin, trip.id, { ...trip, name: '周末更新' });
      await expect(store.saveTrip(admin, trip.id, { ...trip, days: [{ items: [] }] })).rejects.toMatchObject({ status: 409 });
      expect(await store.getTrip(admin, trip.id)).toEqual(edited);
    });
  });
});
