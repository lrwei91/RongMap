import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { withDatabase } = require('./db');
const store = require('./shared-store');
const pg = new PGlite();
const scope = { spaceId: 'places' };
let active;

beforeAll(async () => {
  await pg.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await pg.exec(`INSERT INTO spaces (id,name) VALUES ('places','A'),('other','B');
    INSERT INTO locations (id,space_id,name,address,reason,category,source_type,created_by,latitude,longitude,version,created_at,updated_at) VALUES
      ('a','places','重庆 CAFÉ','河边','推荐 100%_','food','manual','sam',0,0,1,now(),now()),
      ('b','places','鼓山 İ','河边',NULL,'spot',NULL,'sam',26,NULL,1,now(),now()),
      ('c','places','阿店','路线','ΟΣ','food','manual','bob',NULL,NULL,1,now(),now()),
      ('d','places','成都','菜单',NULL,'food',NULL,NULL,NULL,NULL,1,now(),now()),
      ('foreign','other','重庆 CAFÉ','河边','推荐 100%_','food','manual','sam',0,0,1,now(),now());
    INSERT INTO tags (id,space_id,name) VALUES ('one','places','A安静'),('two','places','Z周末'),('other-tag','other','Z周末');
    INSERT INTO location_tags VALUES ('places','a','two'),('places','a','one'),('places','b','two'),('other','foreign','other-tag');
    UPDATE locations SET deleted_at=now() WHERE id='d';`);
  active = await withDatabase(pg, () => store.listActiveLocations(scope));
});
afterAll(() => pg.close());

// Reference the original API semantics independently of the SQL implementation.
function reference(query) {
  const term = (query.q || '').trim().toLowerCase();
  const results = active.filter(p => {
    const text = [p.name, p.address, p.reason, ...p.tags.map(tag => tag.name)].join(' ').toLowerCase();
    const located = p.latitude != null && p.longitude != null;
    return text.includes(term) && (!query.tag || query.tag === 'all' || p.tags.some(tag => tag.id === query.tag))
      && (!query.category || query.category === 'all' || p.category === query.category)
      && (!query.source || query.source === 'all' || p.sourceType === query.source)
      && (!query.member || query.member === 'all' || p.createdBy === query.member)
      && (query.geocoded !== 'yes' || located) && (query.geocoded !== 'no' || !located);
  });
  if (query.sort === 'name') results.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  if (query.sort === 'updated') results.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  const page = query.page || 1;
  const pageSize = query.pageSize || 50;
  return { items: results.slice((page - 1) * pageSize, page * pageSize), total: results.length, page, pageSize };
}

describe('location keyword and tag pagination', () => {
  it.each([
    { q: '  CAFÉ  ' }, { q: 'É 河边 推' }, { q: '推荐 100%_ a安' }, { q: '静 z周末' },
    { q: '%_' }, { q: '%' }, { q: '_' }, { q: '不存在' }, { q: 'i\u0307' }, { q: 'ος' },
    { q: '周末', tag: 'one', category: 'food', member: 'sam', source: 'manual', geocoded: 'yes' },
    { tag: 'two', geocoded: 'no' }, { tag: 'other-tag' }, { tag: 'one', page: 100 },
    { tag: 'two', pageSize: 1, page: 2 }, { q: '河边', sort: 'updated' },
    { sort: 'name', page: 2, pageSize: 1 }, { tag: 'two', sort: 'name' },
    { q: '不存在', sort: 'name' }, { q: '河边', page: 1.5, pageSize: 1.5 }, { q: '河\0' }
  ])('matches the existing API for %j', async query => {
    const result = await withDatabase(pg, () => store.listLocationPage(scope, query));
    expect(result).toEqual(reference(query));
  });

  it('honors tag renames and removals on the next read', async () => {
    await pg.exec("INSERT INTO tags (id,space_id,name) VALUES ('fresh','places','原标签'); INSERT INTO location_tags VALUES ('places','c','fresh')");
    const read = q => withDatabase(pg, () => store.listLocationPage(scope, { q, tag: 'fresh' }));
    expect((await read('原标签')).total).toBe(1);
    await pg.exec("UPDATE tags SET name='新标签' WHERE id='fresh'");
    expect((await read('原标签')).total).toBe(0);
    expect((await read('新标签')).items[0].tags).toEqual([{ id: 'fresh', name: '新标签' }]);
    await pg.exec("DELETE FROM tags WHERE id='fresh'");
    expect((await read('新标签')).total).toBe(0);
  });

  it('preserves Unicode search on databases built without the ICU collation', async () => {
    // Simulate an installation without ICU; the fallback still runs real SQL.
    const query = { q: 'É 河边', sort: 'name' };
    const database = {
      transaction: run => pg.transaction(tx => run({ query(sql, params) {
        if (sql.includes('und-x-icu')) throw Object.assign(new Error('collation und-x-icu does not exist'), { code: '42704' });
        return tx.query(sql, params);
      } }))
    };
    expect(await withDatabase(database, () => store.listLocationPage(scope, query))).toEqual(reference(query));
  });

  it('filters after taking the newest 5,000 active locations', async () => {
    await pg.exec(`INSERT INTO spaces (id,name) VALUES ('large','大空间');
      INSERT INTO locations (id,space_id,name,category,version,created_at,updated_at)
        SELECT 'large-'||n,'large',CASE WHEN n <= 2 THEN '边界' ELSE '普通' END,'food',1,
        now() + n * interval '1 second',now() FROM generate_series(1,5001) n;
      INSERT INTO tags (id,space_id,name) VALUES ('edge','large','边界');
      INSERT INTO location_tags VALUES ('large','large-1','edge'),('large','large-2','edge');`);
    for (const query of [{ q: '边界' }, { tag: 'edge' }, { tag: 'edge', sort: 'name' }]) {
      const result = await withDatabase(pg, () => store.listLocationPage({ spaceId: 'large' }, query));
      expect(result.total).toBe(1);
      expect(result.items.map(row => row.id)).toEqual(['large-2']);
    }
  });
});
