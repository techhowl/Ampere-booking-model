import { describe, expect, it } from 'vitest';
import { bearerMatches, MIN_TOKEN_LENGTH } from './bearer';

const TOKEN = 'a1'.repeat(32); // 64 characters, like openssl rand -hex 32

describe('bearerMatches', () => {
  it('accepts exactly the configured token', () => {
    expect(bearerMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
  });

  it('refuses anything else', () => {
    expect(bearerMatches(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(bearerMatches(`Bearer ${TOKEN.slice(1)}`, TOKEN)).toBe(false);
    expect(bearerMatches(TOKEN, TOKEN)).toBe(false);
    expect(bearerMatches(`bearer ${TOKEN}`, TOKEN)).toBe(false);
    expect(bearerMatches(null, TOKEN)).toBe(false);
  });

  it('is closed when no token, or a guessable one, is configured', () => {
    expect(bearerMatches('Bearer ', undefined)).toBe(false);
    expect(bearerMatches('Bearer ', '')).toBe(false);
    const short = 'x'.repeat(MIN_TOKEN_LENGTH - 1);
    expect(bearerMatches(`Bearer ${short}`, short)).toBe(false);
  });
});
