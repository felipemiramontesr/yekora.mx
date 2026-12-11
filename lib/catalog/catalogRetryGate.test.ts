/**
 * FC 101 F0 evidence: the eight rows of the gate of each attempt to read the catalog (T1.1).
 */
import { describe, expect, it } from 'vitest';
import {
  CATALOG_MAX_ATTEMPTS,
  CATALOG_WAITS_MS,
  decideCatalogAttempt,
} from './catalogRetryGate';

describe('CatalogBuildRetryGate (FC 101 T1.1)', () => {
  it.each([
    [true, true, true, 'CATALOG_RETRY_WAIT'],
    [true, true, false, 'CATALOG_RETRIES_EXHAUSTED'],
    [true, false, true, 'CATALOG_FAIL_FAST'],
    [true, false, false, 'CATALOG_FAIL_FAST'],
    [false, true, true, 'CATALOG_ORIGIN_FORBIDDEN'],
    [false, true, false, 'CATALOG_ORIGIN_FORBIDDEN'],
    [false, false, true, 'CATALOG_ORIGIN_FORBIDDEN'],
    [false, false, false, 'CATALOG_ORIGIN_FORBIDDEN'],
  ] as const)('B=%s R=%s T=%s → %s', (allowed, transient, left, code) => {
    expect(decideCatalogAttempt(allowed, transient, left)).toBe(code);
  });

  it('allows four attempts with waits of 2, 4 and 8 s between them', () => {
    expect(CATALOG_MAX_ATTEMPTS).toBe(4);
    expect(CATALOG_WAITS_MS).toEqual([2_000, 4_000, 8_000]);
  });
});
