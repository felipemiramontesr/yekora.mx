import { describe, expect, it } from 'vitest';
import { crmNumberOf } from './crmNumericSearch';

describe('the figures of the CRM directory in its search box (FC 105 F3b, layer 1)', () => {
  it('reads a plain whole number as a count of orders and the start of an LTV', () => {
    expect(crmNumberOf(' 3 ')).toEqual({
      orders: 3,
      pesosPrefix: '3%',
      exactCents: null,
    });
    expect(crmNumberOf('007')).toEqual({
      orders: 7,
      pesosPrefix: '7%',
      exactCents: null,
    });
    // More orders than a range may name is still the start of an LTV.
    expect(crmNumberOf('150000')).toEqual({
      orders: null,
      pesosPrefix: '150000%',
      exactCents: null,
    });
  });

  it('reads an amount without cents as the start of the whole pesos of an LTV only', () => {
    for (const q of ['$1,500', '1,500', '1500 MXN', '$ 1500', '1,500mxn']) {
      expect(crmNumberOf(q)).toEqual({
        orders: null,
        pesosPrefix: '1500%',
        exactCents: null,
      });
    }
  });

  it('reads an amount with cents as that LTV exactly', () => {
    expect(crmNumberOf('$1,500.50')).toEqual({
      orders: null,
      pesosPrefix: null,
      exactCents: 150_050,
    });
    expect(crmNumberOf('1500.5')).toMatchObject({ exactCents: 150_050 });
    expect(crmNumberOf('.50')).toMatchObject({ exactCents: 50 });
    expect(crmNumberOf('$0.05 MXN')).toMatchObject({ exactCents: 5 });
  });

  it('reads nothing else as a figure', () => {
    for (const q of [
      undefined,
      '',
      '   ',
      '$',
      'MXN',
      'ana',
      '3 pedidos',
      '1,50',
      '1.505',
      '2026-12-15',
      '-3',
      '1234567890123',
    ]) {
      expect(crmNumberOf(q)).toBeNull();
    }
  });
});
