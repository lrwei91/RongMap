import { createRequire } from 'node:module';
import { afterEach, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const store = require('./shared-store');
const { createDuplicateIndex, isDuplicateLocation } = require('./location-duplicate');
const session = require('./server-session');
session.getRequestIdentity = async () => ({ spaceId: 'one' });
const preview = require('./api-v2/import-preview');
const commit = require('./api-v2/import-commit');
const response = () => ({ status(code) { this.code = code; return this; }, json(body) { this.body = body; } });
afterEach(() => vi.restoreAllMocks());

it('keeps first-match precedence after renaming, replacing a source and appending records', () => {
  const rows = [
    { id: 'a', name: ' A B ', address: '完整的地址有八个字' },
    { id: 'b', name: '另一家', sourceId: ' S1 ' },
    { id: 'c', name: 'ab', latitude: 26, longitude: 119, city: '福州', district: '鼓楼' }
  ];
  const index = createDuplicateIndex(rows);
  function compare() {
    for (const candidate of [
      { name: 'ab', address: '前缀完整的地址有八个字', sourceId: 's1' },
      { name: '', sourceId: 's1' }, { ...rows[2], address: '另一地址' },
      { name: 'AB', address: '新地址' }, { name: 'unknown' }
    ]) expect(index.find(candidate)).toEqual(isDuplicateLocation(candidate, rows));
  }
  compare();
  rows[0] = { ...rows[0], name: '新名', sourceId: 's1' };
  index.set(rows[0]);
  rows.push({ id: 'd', name: 'ab', address: '新地址' });
  index.set(rows[3]);
  compare();
});

it('counts malformed records and merges a same-batch duplicate without losing zero coordinates', async () => {
  vi.spyOn(store, 'listImportCandidates').mockResolvedValue([]);
  vi.spyOn(store, 'listActiveLocations').mockResolvedValue([]);
  const create = vi.spyOn(store, 'createLocation').mockImplementation(async (_, item) => ({ ...item, id: 'a', version: 1 }));
  const update = vi.spyOn(store, 'updateLocation').mockImplementation(async (_, id, item) => ({ ...item, id, version: 2 }));
  vi.spyOn(store, 'addActivity').mockResolvedValue();
  const records = [null, { name: 'A', address: 'B', latitude: 0, longitude: 0 }, { name: 'a', address: 'b', latitude: 26, longitude: 119 }];
  const request = { method: 'POST', body: { records } };
  const first = response();
  await preview(request, first);
  expect(first.body).toMatchObject({ newCount: 2, invalidCount: 1 });
  const saved = response();
  await commit(request, saved);
  expect(saved.body).toEqual({ created: 1, updated: 1, invalid: 1, skipped: 0 });
  expect(create.mock.calls[0][1]).toMatchObject({ latitude: 0, longitude: 0 });
  expect(update.mock.calls[0][2]).toMatchObject({ latitude: 0, longitude: 0, version: 1 });
});
