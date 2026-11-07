import { afterAll, beforeAll, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const db = require('./db');
const store = require('./shared-store');
const { createMapTools } = require('../ops/rongmap-mcp/tools');
const pg = new PGlite();
const dispatch = createMapTools(db, store);
const actor = { spaceId: 'test', role: 'admin', user: { id: 'admin', name: '管理员' } };

beforeAll(async () => {
  await pg.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await pg.exec(`
    INSERT INTO spaces (id,name) VALUES ('test','测试空间'),('other','其他空间');
    INSERT INTO profiles (id,username,name) VALUES ('admin','admin','管理员');
    INSERT INTO space_members (space_id,user_id,role) VALUES ('test','admin','admin');
    INSERT INTO tags (id,space_id,name) VALUES ('tag','test','食物');
  `);
});
afterAll(() => pg.close());

it('writes to the same store as RongMap, with deduplication, audit and recoverable deletion', async () => {
  await db.withDatabase(pg, async () => {
    const input = { name: '面馆_100%', address: '测试路 1 号', space_id: 'test', category: 'food' };
    const { location } = await dispatch('create_location', input);
    expect(location).toMatchObject({ space_id: 'test', name: input.name });
    await expect(dispatch('create_location', input)).rejects.toMatchObject({ status: 409 });
    await expect(dispatch('create_location', { ...input, space_id: 'other' })).rejects.toMatchObject({ status: 403 });
    expect((await dispatch('search_locations', { q: '_100%' })).results.map(row => row.id)).toEqual([location.id]);
    expect((await dispatch('search_locations', { q: '100_' })).count).toBe(0);
    await store.updateLocation(actor, location.id, { tagIds: ['tag'] });
    await dispatch('update_location', { id: location.id, name: '面馆更新' });
    expect(await dispatch('get_location', { id: location.id })).toMatchObject({
      name: '面馆更新', source_platform: 'mcp', created_by: 'admin', version: 3, tags: [{ id: 'tag', name: '食物' }]
    });
    expect(await dispatch('delete_location', { id: location.id })).toMatchObject({ soft_deleted: true });
    expect((await dispatch('search_locations', { space_id: 'test' })).count).toBe(0);
    expect((await dispatch('search_locations', { include_deleted: true })).count).toBe(1);
    expect((await store.bootstrap(actor)).trash.map(row => row.id)).toEqual([location.id]);
    expect(await dispatch('stats')).toMatchObject({ locations_total: 1, locations_active: 0, tags_total: 1 });
    const activity = await dispatch('recent_activity');
    expect(activity.activity.map(row => row.action)).toContain('location_deleted');
  });
});

it('returns scoped tags and the new store’s trip days and items', async () => {
  await db.withDatabase(pg, async () => {
    const trip = await store.saveTrip(actor, null, { name: '新行程', days: [{ items: [{ name: '西湖' }] }] });
    expect((await dispatch('list_trips', { space_id: 'test' })).trips.map(row => row.id)).toContain(trip.id);
    expect((await dispatch('list_trips', { space_id: 'other' })).trips).toEqual([]);
    expect(await dispatch('get_trip', { id: trip.id })).toMatchObject({
      name: '新行程', days: [{ day_index: 1 }], items: [{ location_name: '西湖' }]
    });
    expect((await dispatch('list_tags', { space_id: 'test' })).tags.map(row => row.id)).toEqual(['tag']);
  });
});
