import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
// 服务端已移除 legacy 免鉴权身份；单测在加载 handler 前钉住身份解析结果。
const serverSession = require('./server-session');
serverSession.getRequestIdentity = async () => ({
  user: { id: 'test-user', name: '测试成员', email: 'test@rongmap.local' },
  role: 'member',
  spaceId: 'test-space'
});
const store = require('./shared-store');
const handler = require('./api-v2/trips');

function response() {
  return { statusCode: 200, body: null, headers: {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, setHeader(name, value) { this.headers[name] = value; } };
}

describe('trips api', () => {
  afterEach(() => vi.restoreAllMocks());

  it('creates and loads a trip through the flat v2 route contract', async () => {
    vi.spyOn(store, 'saveTrip').mockResolvedValue({ id: 'trip-1', name: '周末路线', version: 1 });
    vi.spyOn(store, 'getTrip').mockResolvedValue({ id: 'trip-1', name: '周末路线', version: 1, days: [] });
    const created = response();
    await handler({ method: 'POST', query: {}, body: { name: '周末路线', days: [{}] } }, created);
    expect(created).toMatchObject({ statusCode: 201, body: { id: 'trip-1' } });
    const loaded = response();
    await handler({ method: 'GET', query: { id: 'trip-1' } }, loaded);
    expect(loaded).toMatchObject({ statusCode: 200, body: { id: 'trip-1', version: 1 } });
  });

  it('returns the latest trip on optimistic version conflict', async () => {
    const conflict = new Error('行程已被其他成员修改');
    conflict.status = 409;
    conflict.latest = { id: 'trip-1', version: 3 };
    conflict.localSummary = { localVersion: 2, latestVersion: 3, changedFields: ['每日安排'] };
    vi.spyOn(store, 'saveTrip').mockRejectedValue(conflict);
    const res = response();
    await handler({ method: 'PUT', query: { id: 'trip-1' }, body: { version: 2 } }, res);
    expect(res).toMatchObject({ statusCode: 409, body: { error: '行程已被其他成员修改', latest: { version: 3 }, localSummary: { changedFields: ['每日安排'] } } });
  });

  it('dispatches route optimization and validates missing ids', async () => {
    vi.spyOn(store, 'optimizeTrip').mockResolvedValue({ id: 'trip-1', optimization: [] });
    const optimized = response();
    await handler({ method: 'PUT', query: { id: 'trip-1' }, body: { action: 'optimize', version: 1 } }, optimized);
    expect(store.optimizeTrip).toHaveBeenCalled();
    const missing = response();
    await handler({ method: 'DELETE', query: {} }, missing);
    expect(missing.statusCode).toBe(400);
  });
});
