import { createRequire } from 'node:module';
import { describe, expect, it, vi, afterEach } from 'vitest';
const require = createRequire(import.meta.url);
// 服务端已移除 legacy 免鉴权身份；单测在加载 handler 前钉住身份解析结果。
const serverSession = require('../server-session');
serverSession.getRequestIdentity = async () => ({
  user: { id: 'test-user', name: '测试成员', email: 'test@rongmap.local' },
  role: 'member',
  spaceId: 'test-space'
});
const store = require('../shared-store');
const handler = require('./roadbook-ai');
const response = () => ({ code: 200, body: null, headers: {}, status(code) { this.code=code; return this; }, json(body) { this.body=body; return this; }, setHeader(key,value) { this.headers[key]=value; } });
afterEach(() => vi.restoreAllMocks());
describe('AI planning endpoint authorization', () => {
  it('rejects locations outside the member space before contacting the AI', async () => {
    vi.spyOn(store,'getTrip').mockResolvedValue({ days: [{items:[]}] });
    vi.spyOn(store,'bootstrap').mockResolvedValue({locations:[{id:'allowed'}]});
    const res=response();
    await handler({ method:'POST',body:{tripId:'trip',locationIds:['foreign']},headers:{} },res);
    expect(res.code).toBe(403);
    expect(res.headers['Cache-Control']).toBe('no-store');
  });
  it('does not expose raw store errors', async () => {
    vi.spyOn(store,'getTrip').mockRejectedValue(new Error('private internal data'));
    const res=response();
    await handler({method:'POST',body:{tripId:'trip'},headers:{}},res);
    expect(res.body.error).toBe('AI规划暂时不可用');
  });
});
