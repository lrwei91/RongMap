import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createHandler } = require('./wx-session');

const response = () => ({
  statusCode: 200, body: null, headers: {},
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
  setHeader(name, value) { this.headers[name] = value; }
});

describe('微信登录接口', () => {
  it('refuses missing WeChat codes before contacting WeChat or the database', async () => {
    const exchange = vi.fn();
    const login = vi.fn();
    const res = response();
    await createHandler(exchange, login)({ method: 'POST', body: {} }, res);
    expect(res).toMatchObject({ statusCode: 400, headers: { 'Cache-Control': 'no-store' } });
    expect(exchange).not.toHaveBeenCalled();
    expect(login).not.toHaveBeenCalled();
  });

  it('uses the server-verified WeChat identity and ignores a caller-supplied openid', async () => {
    const login = vi.fn().mockResolvedValue({ access_token: 'mock' });
    const res = response();
    await createHandler(async () => 'verified-openid', login)({
      method: 'POST', body: { code: 'wechat-code', openid: 'forged-openid', role: 'admin' }
    }, res);
    expect(login).toHaveBeenCalledWith('verified-openid');
    expect(res).toMatchObject({ statusCode: 200, body: { access_token: 'mock' } });
  });
});
