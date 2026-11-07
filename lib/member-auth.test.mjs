import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { normalizeUsername } = require('./member-auth');

describe('member username', () => {
  it('normalizes case and surrounding spaces consistently', () => {
    expect(normalizeUsername(' Afu ')).toBe('afu');
  });

  it('rejects invalid usernames before querying the database', () => {
    expect(() => normalizeUsername('bad@name')).toThrow('用户名需为');
    expect(() => normalizeUsername('ab')).toThrow('用户名需为');
  });
});
