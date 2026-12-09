import { createRequire } from 'node:module';
import { afterEach, expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const store = require('../miniprogram/utils/store');
const session = require('../miniprogram/utils/session');
const api = require('../miniprogram/utils/api');
afterEach(() => { store.reset(); vi.restoreAllMocks(); });

it('shares overlapping loads and coalesces post-write refreshes into a fresh read', async () => {
  vi.spyOn(session, 'ensureIdentity').mockResolvedValue({ uid: 'test' });
  const resolvers = [];
  const read = vi.spyOn(api, 'bootstrap').mockImplementation(() => new Promise(resolve => resolvers.push(resolve)));
  const first = store.load();
  expect(store.load()).toBe(first);
  const refreshed = store.refresh();
  expect(store.refresh()).toBe(refreshed);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  resolvers[0]({ locations: [], activity: [] });
  await first;
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  resolvers[1]({ locations: [{ id: 'new' }], activity: [] });
  expect((await refreshed).locations).toEqual([{ id: 'new' }]);
});

it('discards a pending response and queued refresh on logout', async () => {
  vi.spyOn(session, 'ensureIdentity').mockResolvedValue({ uid: 'previous' });
  let release;
  const read = vi.spyOn(api, 'bootstrap').mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const first = store.load();
  const queued = store.refresh();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  store.reset();
  release({ locations: [{ id: 'old' }], activity: [] });
  await Promise.all([first, queued]);
  expect(store.getState()).toMatchObject({ status: 'idle', locations: [] });
  expect(read).toHaveBeenCalledTimes(1);
});
