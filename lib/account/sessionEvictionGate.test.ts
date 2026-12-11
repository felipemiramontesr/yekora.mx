/**
 * FC 101 F1 evidence: the four rows of the gate of the account area on a refusal (T1.2).
 */
import { describe, expect, it } from 'vitest';
import {
  decideSessionEviction,
  SESSION_RECHECK_MS,
} from './sessionEvictionGate';

describe('SessionExpiryEvictionGate (FC 101 T1.2)', () => {
  it.each([
    [true, true, 'SESSION_EVICTED_WITH_NOTICE'],
    [true, false, 'SIGNIN_QUIET_REDIRECT'],
    [false, true, 'SESSION_KEEP_CURRENT'],
    [false, false, 'SESSION_KEEP_CURRENT'],
  ] as const)('E=%s S=%s → %s', (expired, signedIn, code) => {
    expect(decideSessionEviction(expired, signedIn)).toBe(code);
  });

  it('trusts a confirmed session for one minute', () => {
    expect(SESSION_RECHECK_MS).toBe(60_000);
  });
});
