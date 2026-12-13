/**
 * FC 103 F2 evidence: each `Intl` formatter is built once per language and options, and writes
 * exactly what a fresh one would.
 */
import { describe, expect, it } from 'vitest';
import {
  collator,
  dateTimeFormat,
  numberFormat,
  pluralRules,
} from './intlCache';

describe('intlCache', () => {
  it('keeps one NumberFormat per language and options, with the output of a fresh one', () => {
    const money = { style: 'currency', currency: 'MXN' } as const;
    const first = numberFormat('es-MX', money);
    expect(numberFormat('es-MX', money)).toBe(first);
    expect(numberFormat('en', money)).not.toBe(first);
    expect(numberFormat('es-MX', { ...money, currency: 'USD' })).not.toBe(
      first
    );
    expect(first.format(4850)).toBe(
      new Intl.NumberFormat('es-MX', money).format(4850)
    );
    expect(numberFormat('es-MX').format(1234.5)).toBe(
      new Intl.NumberFormat('es-MX').format(1234.5)
    );
  });

  it('keeps one DateTimeFormat per language and options', () => {
    const long = { dateStyle: 'long', timeZone: 'UTC' } as const;
    const day = new Date('2026-10-16T00:00:00Z');
    expect(dateTimeFormat('es-MX', long)).toBe(dateTimeFormat('es-MX', long));
    expect(dateTimeFormat('es-MX', long).format(day)).toBe(
      '16 de octubre de 2026'
    );
    expect(dateTimeFormat('en').format(day)).toBe(
      new Intl.DateTimeFormat('en').format(day)
    );
  });

  it('keeps one PluralRules and one Collator per language', () => {
    expect(pluralRules('en')).toBe(pluralRules('en'));
    expect(pluralRules('en').select(1)).toBe('one');
    expect(pluralRules('es-MX').select(3)).toBe('other');
    const first = collator('es-MX');
    expect(collator('es-MX')).toBe(first);
    const words = ['ñu', 'nube', 'Árbol', 'zorro'];
    expect([...words].sort(first.compare)).toEqual(
      [...words].sort(new Intl.Collator('es-MX').compare)
    );
  });
});
