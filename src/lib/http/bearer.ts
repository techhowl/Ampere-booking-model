import { timingSafeEqual } from 'node:crypto';

/**
 * Shorter than this, a configured token is treated as not configured. A
 * guessable password on an endpoint that writes leads is worse than none:
 * `openssl rand -hex 32` gives 64 characters.
 */
export const MIN_TOKEN_LENGTH = 32;

/**
 * `Authorization: Bearer <expected>`, compared in constant time.
 *
 * Unset (or too short) means closed, never open: an endpoint that falls open
 * when a variable is missing is a free button for anyone who finds it.
 */
export function bearerMatches(header: string | null, expected: string | undefined): boolean {
  if (!expected || expected.length < MIN_TOKEN_LENGTH) return false;
  if (!header?.startsWith('Bearer ')) return false;

  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
