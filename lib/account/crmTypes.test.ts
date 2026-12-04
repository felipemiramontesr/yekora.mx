import { describe, expect, it } from 'vitest';
import {
  crmNoteCreateSchema,
  crmTagCreateSchema,
  crmTagPatchSchema,
  segmentOf,
} from './crmTypes';

/** The cut of T0.1: $10,000.00 MXN or five paid orders. */
const VIP_LTV_MXN_CENTS = 1_000_000;
const VIP_ORDER_COUNT = 5;

describe('the CRM contract (FC 087)', () => {
  it('cuts the segments exactly as T0.1 says', () => {
    expect(segmentOf(VIP_LTV_MXN_CENTS, 1)).toBe('VIP');
    expect(segmentOf(0, VIP_ORDER_COUNT)).toBe('VIP');
    expect(segmentOf(VIP_LTV_MXN_CENTS - 1, VIP_ORDER_COUNT - 1)).toBe(
      'REPEAT'
    );
    expect(segmentOf(50_000, 2)).toBe('REPEAT');
    expect(segmentOf(50_000, 1)).toBe('NEW');
    expect(segmentOf(0, 0)).toBe('PROSPECT');
  });

  it('takes a tag with a slug of lower case, digits and dashes only', () => {
    expect(
      crmTagCreateSchema.parse({ slug: 'mayoreo-2026', name: '  Mayoreo ' })
        .name
    ).toBe('Mayoreo');
    for (const slug of ['A', 'con espacio', 'Mayúscula', 'x'.repeat(49)]) {
      expect(
        crmTagCreateSchema.safeParse({ slug, name: 'Mayoreo' }).success
      ).toBe(false);
    }
  });

  it('changes a tag only with something to change and never its slug', () => {
    expect(crmTagPatchSchema.safeParse({ isActive: false }).success).toBe(true);
    expect(crmTagPatchSchema.safeParse({}).success).toBe(false);
    expect(crmTagPatchSchema.safeParse({ slug: 'otra' }).success).toBe(false);
  });

  it('keeps a note between 3 and 1000 characters once trimmed', () => {
    expect(crmNoteCreateSchema.safeParse({ body: '  ok  ' }).success).toBe(
      false
    );
    expect(crmNoteCreateSchema.parse({ body: ' Llamó ' }).body).toBe('Llamó');
    expect(
      crmNoteCreateSchema.safeParse({ body: 'x'.repeat(1001) }).success
    ).toBe(false);
  });
});
