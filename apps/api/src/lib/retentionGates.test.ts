import { describe, expect, it } from 'vitest';
import {
  computeRetentionDeadline,
  evaluateBlockedOrderAccess,
  evaluateCancelBlockedNotice,
  evaluateOrderPurgeEligibility,
  isTerminalOrderStatus,
  retentionCutoff,
  TERMINAL_ORDER_STATUS_IDS,
} from './retentionGates';

/** The 16 rows of T1.1 of FC 095, in the order of the contract: T, C, H, O → code. */
const PURGE_ROWS: ReadonlyArray<[boolean, boolean, boolean, boolean, string]> =
  [
    [true, true, true, true, 'RETENTION_PURGE_ELIGIBLE'],
    [true, true, true, false, 'RETENTION_OPEN_EXCEPTION'],
    [true, true, false, true, 'RETENTION_LEGAL_HOLD'],
    [true, true, false, false, 'RETENTION_LEGAL_HOLD'],
    [true, false, true, true, 'RETENTION_ORDER_ACTIVE'],
    [true, false, true, false, 'RETENTION_ORDER_ACTIVE'],
    [true, false, false, true, 'RETENTION_ORDER_ACTIVE'],
    [true, false, false, false, 'RETENTION_ORDER_ACTIVE'],
    [false, true, true, true, 'RETENTION_PERIOD_ACTIVE'],
    [false, true, true, false, 'RETENTION_PERIOD_ACTIVE'],
    [false, true, false, true, 'RETENTION_PERIOD_ACTIVE'],
    [false, true, false, false, 'RETENTION_PERIOD_ACTIVE'],
    [false, false, true, true, 'RETENTION_PERIOD_ACTIVE'],
    [false, false, true, false, 'RETENTION_PERIOD_ACTIVE'],
    [false, false, false, true, 'RETENTION_PERIOD_ACTIVE'],
    [false, false, false, false, 'RETENTION_PERIOD_ACTIVE'],
  ];

describe('OrderPurgeEligibilityGate (FC 095 T1.1)', () => {
  it('has the 16 rows of the truth table', () => {
    expect(PURGE_ROWS).toHaveLength(16);
  });

  it.each(PURGE_ROWS)(
    'T=%s C=%s H=%s O=%s answers %s',
    (retentionElapsed, terminalStatus, noLegalHold, noOpenExceptions, code) => {
      const verdict = evaluateOrderPurgeEligibility({
        retentionElapsed,
        terminalStatus,
        noLegalHold,
        noOpenExceptions,
      });
      expect(verdict.code).toBe(code);
      expect(verdict.eligible).toBe(code === 'RETENTION_PURGE_ELIGIBLE');
    }
  );
});

/** The 8 rows of T1.2: P, I, R → code. */
const ACCESS_ROWS: ReadonlyArray<[boolean, boolean, boolean, string]> = [
  [true, true, true, 'BLOCKED_ACCESS_GRANTED'],
  [true, true, false, 'BLOCKED_ACCESS_REASON_REQUIRED'],
  [true, false, true, 'BLOCKED_ORDER_HIDDEN'],
  [true, false, false, 'BLOCKED_ORDER_HIDDEN'],
  [false, true, true, 'BLOCKED_ACCESS_FORBIDDEN'],
  [false, true, false, 'BLOCKED_ACCESS_FORBIDDEN'],
  [false, false, true, 'BLOCKED_ACCESS_FORBIDDEN'],
  [false, false, false, 'BLOCKED_ACCESS_FORBIDDEN'],
];

describe('BlockedOrderAccessGate (FC 095 T1.2)', () => {
  it('has the 8 rows of the truth table', () => {
    expect(ACCESS_ROWS).toHaveLength(8);
  });

  it.each(ACCESS_ROWS)(
    'P=%s I=%s R=%s answers %s',
    (hasRetentionPerm, includeBlocked, hasReason, code) => {
      const verdict = evaluateBlockedOrderAccess({
        hasRetentionPerm,
        includeBlocked,
        accessReason: hasReason ? 'Requerimiento del SAT 2027' : undefined,
      });
      expect(verdict.code).toBe(code);
      expect(verdict.allowed).toBe(code === 'BLOCKED_ACCESS_GRANTED');
    }
  );

  it('asks for five characters once trimmed, never for blanks', () => {
    const ask = (accessReason: string) =>
      evaluateBlockedOrderAccess({
        hasRetentionPerm: true,
        includeBlocked: true,
        accessReason,
      }).code;
    expect(ask('    ab   ')).toBe('BLOCKED_ACCESS_REASON_REQUIRED');
    expect(ask('abcd')).toBe('BLOCKED_ACCESS_REASON_REQUIRED');
    expect(ask('  abcde ')).toBe('BLOCKED_ACCESS_GRANTED');
  });
});

describe('the retention term (FC 095 T2.1)', () => {
  it('ends on the 1st of May of Y + 11, at midnight in Mexico City', () => {
    expect(
      computeRetentionDeadline(new Date('2026-12-08T18:00:00Z')).toISOString()
    ).toBe('2037-05-01T06:00:00.000Z');
    expect(
      computeRetentionDeadline(new Date('2026-01-01T06:00:00Z')).toISOString()
    ).toBe('2037-05-01T06:00:00.000Z');
  });

  it('reads the year in Mexico City, so the last night of a year still belongs to it', () => {
    // 2027-01-01T03:00Z is still 31 December 2026 in Mexico City.
    expect(
      computeRetentionDeadline(new Date('2027-01-01T03:00:00Z')).toISOString()
    ).toBe('2037-05-01T06:00:00.000Z');
    expect(
      computeRetentionDeadline(new Date('2027-01-01T06:00:00Z')).toISOString()
    ).toBe('2038-05-01T06:00:00.000Z');
  });

  it('always falls more than 10 full years after the order, whatever the day it was made', () => {
    for (const day of [
      '2026-01-01T06:00:00Z',
      '2026-05-01T05:59:59Z',
      '2026-06-15T12:00:00Z',
      '2026-12-31T23:59:59Z',
      '2028-02-29T12:00:00Z',
    ]) {
      const created = new Date(day);
      const tenYears = new Date(created);
      tenYears.setUTCFullYear(tenYears.getUTCFullYear() + 10);
      expect(computeRetentionDeadline(created) > tenYears).toBe(true);
    }
  });

  it('puts the cutoff of the database exactly where the deadline of the gate says', () => {
    const created = [
      '2025-12-31T23:59:59Z',
      '2026-01-01T05:59:59Z',
      '2026-01-01T06:00:00Z',
      '2026-07-04T12:00:00Z',
      '2027-01-01T05:59:59Z',
      '2027-01-01T06:00:00Z',
    ].map((day) => new Date(day));
    const clocks = [
      '2036-12-31T23:59:59Z',
      '2037-04-30T23:59:59Z',
      '2037-05-01T05:59:59Z',
      '2037-05-01T06:00:00Z',
      '2037-12-31T23:59:59Z',
      '2038-01-01T03:00:00Z',
      '2038-05-01T05:59:59Z',
      '2038-05-01T06:00:00Z',
    ].map((day) => new Date(day));
    for (const now of clocks) {
      const cutoff = retentionCutoff(now);
      for (const order of created) {
        expect(order < cutoff).toBe(computeRetentionDeadline(order) <= now);
      }
    }
  });

  it('starts counting from the 1st of January in Mexico City', () => {
    expect(
      retentionCutoff(new Date('2037-05-01T06:00:00Z')).toISOString()
    ).toBe('2027-01-01T06:00:00.000Z');
    expect(
      retentionCutoff(new Date('2037-05-01T05:59:59Z')).toISOString()
    ).toBe('2026-01-01T06:00:00.000Z');
  });
});

describe('the terminal statuses (FC 095 T1.1 C)', () => {
  it('are expired, cancelled, refunded and delivered, and nothing on its way', () => {
    expect(TERMINAL_ORDER_STATUS_IDS).toEqual([3, 4, 5, 9]);
    for (const id of [3, 4, 5, 9]) expect(isTerminalOrderStatus(id)).toBe(true);
    for (const id of [1, 2, 6, 7, 8]) {
      expect(isTerminalOrderStatus(id)).toBe(false);
    }
  });
});

describe('CancelBlockedNoticeGate (FC 096 T1.2)', () => {
  it.each([
    [3, true, 'CANCEL_NOTICE_WITH_BLOCKED_PERIOD'],
    [1, true, 'CANCEL_NOTICE_WITH_BLOCKED_PERIOD'],
    [0, false, 'CANCEL_NOTICE_NO_ORDERS'],
  ])(
    'with %i blocked orders: period in the mail is %s (%s)',
    (blockedOrdersCount, withBlockedPeriod, code) => {
      expect(evaluateCancelBlockedNotice({ blockedOrdersCount })).toEqual({
        withBlockedPeriod,
        code,
      });
    }
  );
});
