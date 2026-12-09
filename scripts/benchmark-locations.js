// Usage: node scripts/benchmark-locations.js [RongMap checkout with dependencies]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { PGlite } = require('@electric-sql/pglite');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const load = createRequire(path.join(root, 'package.json'));

async function measure(handler, request, verify) {
  const samples = [];
  for (let trial = 0; trial < 6; trial++) {
    let body;
    const start = performance.now();
    await handler(request, {
      status(code) { assert.equal(code, 200); return this; },
      json(result) { body = JSON.stringify(result); }
    });
    const elapsed = performance.now() - start;
    verify(JSON.parse(body));
    if (trial > 0) samples.push(elapsed);
  }
  return Number(samples.sort((a, b) => a - b)[2].toFixed(2));
}

async function main() {
  const pg = new PGlite();
  try {
    await pg.exec(fs.readFileSync(path.join(root, 'db/schema.sql'), 'utf8'));
    await pg.exec(`
      INSERT INTO spaces (id,name) VALUES ('bench','bench');
      INSERT INTO locations (space_id,id,name,address,latitude,longitude,category,version,created_at,updated_at)
      SELECT 'bench', n::text, '地点'||n, '地址'||n, 26, 119, 'food', 1,
        '2026-01-01'::timestamp + n * interval '1 second', now()
      FROM generate_series(1,5000) n;
      ANALYZE locations;`);
    // Only identity resolution is stubbed. Exercise the real handlers and SQL.
    load('./lib/server-session').getRequestIdentity = async () => ({ spaceId: 'bench', user: {} });
    const records = Array.from({ length: 1000 }, (_, index) => ({
      name: (index % 2 ? '地点' : '新增') + (index + 1),
      address: '地址' + (index + 1), latitude: 26, longitude: 119
    }));
    await load('./lib/db').withDatabase(pg, async () => {
      const listMs = await measure(load('./lib/api-v2/locations'), {
        method: 'GET', query: { page: 2, pageSize: 50 }
      }, (page) => {
        assert.equal(page.total, 5000);
        assert.deepEqual(page.items.map(item => item.id), Array.from({ length: 50 }, (_, i) => String(4950 - i)));
      });
      const previewMs = await measure(load('./lib/api-v2/import-preview'), {
        method: 'POST', body: { records }
      }, (preview) => {
        assert.equal(preview.newCount, 500);
        assert.equal(preview.duplicateCount, 500);
        assert.deepEqual(preview.items, records.map((_, index) => index % 2
          ? { index, status: 'duplicate', existingId: String(index + 1) }
          : { index, status: 'new' }));
      });
      await pg.exec(`
        INSERT INTO tags (id,space_id,name) VALUES ('weekend','bench','周末'), ('coffee','bench','咖啡');
        INSERT INTO location_tags SELECT 'bench',id,'weekend' FROM locations WHERE id::int % 2 = 0;
        INSERT INTO location_tags SELECT 'bench',id,'coffee' FROM locations WHERE id::int % 10 = 0;
        UPDATE locations SET reason='沿江 SUNSET' WHERE id::int % 5 = 0;
        ANALYZE location_tags; ANALYZE locations;`);
      const timings = { pageMedianMs: listMs, importPreviewMedianMs: previewMs };
      for (const pageNumber of [1, 100, 101]) {
        timings['recentPage' + pageNumber + 'Ms'] = await measure(load('./lib/api-v2/locations'), {
          method: 'GET', query: { page: pageNumber, pageSize: 50 }
        }, page => {
          assert.equal(page.total, 5000);
          const first = 5000 - (pageNumber - 1) * 50;
          const ids = Array.from({ length: Math.max(0, Math.min(50, first)) }, (_, i) => String(first - i));
          assert.deepEqual(page.items.map(item => item.id), ids);
          for (const item of page.items) {
            assert.deepEqual(item.tags.map(tag => tag.id).sort(), [
              ...(Number(item.id) % 10 === 0 ? ['coffee'] : []),
              ...(Number(item.id) % 2 === 0 ? ['weekend'] : [])
            ]);
          }
        });
      }
      const searches = [
        ['keywordMs', { q: '咖啡' }, 10],
        ['tagMs', { tag: 'weekend' }, 2],
        ['combinedMs', { q: 'sunset', tag: 'weekend', category: 'food', geocoded: 'yes' }, 10],
        ['phraseMs', { q: '江 sunSET', tag: 'coffee' }, 10]
      ];
      for (const [label, filters, stride] of searches) {
        timings[label] = await measure(load('./lib/api-v2/locations'), {
          method: 'GET', query: { ...filters, page: 2, pageSize: 20 }
        }, result => {
          assert.equal(result.total, 5000 / stride);
          assert.deepEqual(result.items.map(row => row.id), Array.from({ length: 20 }, (_, i) => String(5000 - (20 + i) * stride)));
        });
      }
      console.log(JSON.stringify(timings));
    });
  } finally {
    await pg.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
