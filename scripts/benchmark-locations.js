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
      console.log(JSON.stringify({ pageMedianMs: listMs, importPreviewMedianMs: previewMs }));
    });
  } finally {
    await pg.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
