import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const session = require('./session');

function createResponse() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    setHeader() { return this; },
    json(body) { this.body = body; return this; }
  };
}

describe('用户名登录入口', () => {
  it('没有用户名时直接拒绝，不查询数据库', async () => {
    const res = createResponse();
    await session({ method: 'POST', body: { username: '  ' } }, res);
    expect(res).toMatchObject({ statusCode: 400, body: { error: '请输入用户名' } });
  });

  it('未配置登录服务时返回 503', async () => {
    vi.stubEnv('DATABASE_URL', undefined);
    vi.stubEnv('PGDATABASE', undefined);
    try {
      const res = createResponse();
      await session({ method: 'POST', body: { username: 'afu' } }, res);
      expect(res.statusCode).toBe(503);
    } finally { vi.unstubAllEnvs(); }
  });

  it('拒绝不支持的方法', async () => {
    const res = createResponse();
    await session({ method: 'GET' }, res);
    expect(res.statusCode).toBe(405);
  });
});