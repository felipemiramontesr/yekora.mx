import { describe, expect, it, vi } from 'vitest';
import {
  computeBackupAgeMs,
  evaluateRestoreDrill,
  evaluateRpoCompliance,
  RPO_BUDGET_MS,
  RPO_MAX_FUTURE_SKEW_MS,
  RTO_BUDGET_MS,
  type RestoreDrillCode,
  type RestoreDrillEvidence,
  verifyMediaBlobs,
} from './drDrill';

/** Every combination of `size` truth values, first input slowest, as the tables list them. */
const combinations = (size: number): boolean[][] =>
  Array.from({ length: 2 ** size }, (_, row) =>
    Array.from(
      { length: size },
      (_, bit) => ((row >> (size - 1 - bit)) & 1) === 0
    )
  );

/** Evidence that makes each input of T1.1 true or false. */
function evidenceOf(
  t: boolean,
  c: boolean,
  m: boolean,
  p: boolean,
  r: boolean
): RestoreDrillEvidence {
  return {
    tamperRejected: t,
    rowCountParity: c,
    sourceMediaCount: 6,
    restoredMediaCount: 6,
    minMedia: 6,
    mediaDigestMismatches: m ? 0 : 1,
    schemaFingerprintMatch: p,
    restoreElapsedMs: r ? 42_000 : RTO_BUDGET_MS + 1,
  };
}

/** What T1.1 answers: the first input that fails, in the order T, C, M, P, R. */
function expected([t, c, m, p, r]: boolean[]): RestoreDrillCode {
  if (!t) return 'DR_TAMPER_GUARD_FAILED';
  if (!c) return 'DR_ROW_COUNT_MISMATCH';
  if (!m) return 'DR_MEDIA_INTEGRITY_FAILED';
  if (!p) return 'DR_SCHEMA_DRIFT';
  return r ? 'DR_DRILL_CERTIFIED' : 'DR_RTO_EXCEEDED';
}

describe('the budgets of FC 090 (T2.1)', () => {
  it('are 15 minutes of RTO, one hour of RPO and five minutes of clock skew', () => {
    expect(RTO_BUDGET_MS).toBe(900_000);
    expect(RPO_BUDGET_MS).toBe(3_600_000);
    expect(RPO_MAX_FUTURE_SKEW_MS).toBe(300_000);
  });
});

describe('T1.1 · RestoreIntegrityGate(T, C, M, P, R)', () => {
  const rows = combinations(5);

  it('has the 32 rows of the table', () => {
    expect(rows).toHaveLength(32);
    expect(new Set(rows.map((row) => row.join())).size).toBe(32);
  });

  it.each(rows)('T=%s C=%s M=%s P=%s R=%s answers its row', (t, c, m, p, r) => {
    expect(evaluateRestoreDrill(evidenceOf(t, c, m, p, r))).toBe(
      expected([t, c, m, p, r])
    );
  });

  it('fails M when a blob is missing, when there are fewer than the minimum, or when one changed', () => {
    const certified = evidenceOf(true, true, true, true, true);
    for (const change of [
      { restoredMediaCount: 5 },
      { sourceMediaCount: 5, restoredMediaCount: 5 },
      { mediaDigestMismatches: 2 },
    ]) {
      expect(evaluateRestoreDrill({ ...certified, ...change })).toBe(
        'DR_MEDIA_INTEGRITY_FAILED'
      );
    }
  });

  it('holds R at the budget itself, and refuses a negative time', () => {
    const certified = evidenceOf(true, true, true, true, true);
    expect(
      evaluateRestoreDrill({ ...certified, restoreElapsedMs: RTO_BUDGET_MS })
    ).toBe('DR_DRILL_CERTIFIED');
    expect(evaluateRestoreDrill({ ...certified, restoreElapsedMs: -1 })).toBe(
      'DR_RTO_EXCEEDED'
    );
  });
});

describe('T1.2 · RpoComplianceGate(B, F)', () => {
  it.each([
    [true, true, 'DR_RPO_COMPLIANT'],
    [true, false, 'DR_RPO_EXCEEDED'],
    [false, true, 'DR_NO_BACKUP_EVIDENCE'],
    [false, false, 'DR_NO_BACKUP_EVIDENCE'],
  ] as const)('B=%s F=%s answers %s', (b, f, code) => {
    expect(
      evaluateRpoCompliance({
        hasValidBackup: b,
        backupAgeMs: f ? 1_800_000 : RPO_BUDGET_MS + 1,
      })
    ).toBe(code);
  });

  it('holds F at one hour itself and at age 0, and refuses a negative age', () => {
    for (const [backupAgeMs, code] of [
      [RPO_BUDGET_MS, 'DR_RPO_COMPLIANT'],
      [0, 'DR_RPO_COMPLIANT'],
      [-1, 'DR_RPO_EXCEEDED'],
    ] as const) {
      expect(evaluateRpoCompliance({ hasValidBackup: true, backupAgeMs })).toBe(
        code
      );
    }
  });
});

describe('the age of a backup comes from its createdAt (T0.2, T2.1)', () => {
  const created = Date.UTC(2026, 11, 5, 13, 0, 0);

  it('is now minus createdAt', () => {
    expect(computeBackupAgeMs(created + 1_234, created)).toBe(1_234);
  });

  it('reads a server clock up to five minutes ahead as age 0', () => {
    expect(computeBackupAgeMs(created - 1, created)).toBe(0);
    expect(computeBackupAgeMs(created - RPO_MAX_FUTURE_SKEW_MS, created)).toBe(
      0
    );
  });

  it('keeps an age further ahead negative, so F fails', () => {
    const age = computeBackupAgeMs(
      created - RPO_MAX_FUTURE_SKEW_MS - 1,
      created
    );
    expect(age).toBe(-RPO_MAX_FUTURE_SKEW_MS - 1);
    expect(
      evaluateRpoCompliance({ hasValidBackup: true, backupAgeMs: age })
    ).toBe('DR_RPO_EXCEEDED');
  });
});

describe('verifyMediaBlobs (T2.2)', () => {
  /** A connection that answers the two queries in turn. */
  const answering = (...results: unknown[][]) => {
    const query = vi.fn();
    for (const rows of results) query.mockResolvedValueOnce([rows, []]);
    return { query };
  };

  it('hashes every image on the server and counts the ones that changed', async () => {
    const connection = answering(
      [{ total: 1 }],
      [{ count: '6', totalBytes: '1258291', mismatches: '1' }]
    );
    await expect(
      verifyMediaBlobs(connection, 'yekora_restore')
    ).resolves.toEqual({
      count: 6,
      totalBytes: 1_258_291,
      mismatches: 1,
    });
    expect(connection.query).toHaveBeenLastCalledWith(
      expect.stringContaining('SHA2(media_data, 256) <> sha256'),
      ['yekora_restore']
    );
  });

  it('answers no images for a schema without the table, as a backup older than 006', async () => {
    const connection = answering([{ total: 0 }]);
    await expect(verifyMediaBlobs(connection, 'yekora_old')).resolves.toEqual({
      count: 0,
      totalBytes: 0,
      mismatches: 0,
    });
    expect(connection.query).toHaveBeenCalledTimes(1);
  });
});
