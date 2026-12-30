import { describe, expect, it } from 'vitest';
import { mexicoDateOf, mexicoToUtc, utcToMexico } from './mexicoTime';

describe('the time of Mexico City and UTC (FC 085 T2.11)', () => {
  it('sends noon in Mexico City as 18:00 UTC, never as noon UTC', () => {
    expect(mexicoToUtc('2026-12-02T12:00')).toBe('2026-12-02T18:00:00.000Z');
    expect(mexicoToUtc('2026-12-02T12:00')).not.toBe(
      '2026-12-02T12:00:00.000Z'
    );
  });

  it('keeps UTC−6 in summer too: Mexico City has no daylight saving since 2022', () => {
    expect(mexicoToUtc('2026-06-15T12:00')).toBe('2026-06-15T18:00:00.000Z');
  });

  it('crosses midnight into the next UTC day', () => {
    expect(mexicoToUtc('2026-12-31T23:59')).toBe('2027-01-01T05:59:00.000Z');
  });

  it('refuses what is not a time the input holds', () => {
    for (const typed of [
      '',
      '2026-12-02',
      '2026-12-02 12:00',
      '2026-13-40T99:99',
    ]) {
      expect(mexicoToUtc(typed)).toBeNull();
    }
  });

  it('shows a UTC instant back in Mexico City time, for the input and the lists', () => {
    expect(utcToMexico('2026-12-02T18:00:00.000Z')).toBe('2026-12-02T12:00');
    expect(utcToMexico('2027-01-01T05:59:00.000Z')).toBe('2026-12-31T23:59');
    expect(utcToMexico(mexicoToUtc('2026-12-05T00:00') as string)).toBe(
      '2026-12-05T00:00'
    );
  });

  it('tells the day it is there, which starts at 06:00 UTC (FC 144)', () => {
    expect(mexicoDateOf(new Date('2027-01-01T05:59:59.999Z'))).toBe(
      '2026-12-31'
    );
    expect(mexicoDateOf(new Date('2027-01-01T06:00:00.000Z'))).toBe(
      '2027-01-01'
    );
  });
});
