import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const v2Dispatcher = require('../api/v2/[route]');

function createResponse() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

describe('API dispatchers', () => {
  it('exposes every v2 route through one dispatcher', () => {
    expect(Object.keys(v2Dispatcher.handlers).sort()).toEqual([
      'bootstrap', 'bulk', 'discovery', 'import-commit', 'import-preview', 'locations',
      'members', 'mp', 'public-share', 'recommendations', 'roadbook', 'roadbook-ai', 'session', 'share-links', 'tags',
      'trash', 'travel-guide', 'trips', 'wx-session'
    ]);
  });

  it('dispatches a v2 route without changing req/res', async () => {
    const original = v2Dispatcher.handlers.bootstrap;
    const target = vi.fn(async (req, res) => res.status(204).json({ route: req.query.route }));
    v2Dispatcher.handlers.bootstrap = target;
    const req = { method: 'GET', query: { route: 'bootstrap' } };
    const res = createResponse();
    await v2Dispatcher(req, res);
    expect(target).toHaveBeenCalledWith(req, res);
    expect(res).toMatchObject({ statusCode: 204, body: { route: 'bootstrap' } });
    v2Dispatcher.handlers.bootstrap = original;
  });

  it('returns 404 for unknown v2 routes', async () => {
    const v2Response = createResponse();
    await v2Dispatcher({ query: { route: 'missing' } }, v2Response);
    expect(v2Response).toMatchObject({ statusCode: 404, body: { error: '接口不存在' } });
  });
});
