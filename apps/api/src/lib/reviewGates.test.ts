/**
 * FC 094 T2.1 and T2.2 evidence: the 16 rows of the eligibility gate, the 8 of the moderation gate
 * with its transitions and its closed catalog of rejections, the plain-text rule with each form of
 * link, the one rounding of the average and the name a review shows.
 */
import { describe, expect, it } from 'vitest';
import { REJECTION_CODES } from '../../../../lib/account/reviewTypes';
import {
  evaluateReviewEligibility,
  evaluateReviewModeration,
  formatReviewerDisplayName,
  roundReviewAverage,
  validateReviewText,
} from './reviewGates';

describe('ReviewEligibilityGate (T1.1, 16 rows)', () => {
  const T = true;
  const F = false;
  it.each([
    [T, T, T, T, 'REVIEW_ALLOWED'],
    [T, T, T, F, 'REVIEW_PRODUCT_ALREADY_REVIEWED'],
    [T, T, F, T, 'REVIEW_LINE_REFUNDED'],
    [T, T, F, F, 'REVIEW_LINE_REFUNDED'],
    [T, F, T, T, 'REVIEW_ORDER_NOT_DELIVERED'],
    [T, F, T, F, 'REVIEW_ORDER_NOT_DELIVERED'],
    [T, F, F, T, 'REVIEW_ORDER_NOT_DELIVERED'],
    [T, F, F, F, 'REVIEW_ORDER_NOT_DELIVERED'],
    [F, T, T, T, 'REVIEW_ORDER_NOT_OWNED'],
    [F, T, T, F, 'REVIEW_ORDER_NOT_OWNED'],
    [F, T, F, T, 'REVIEW_ORDER_NOT_OWNED'],
    [F, T, F, F, 'REVIEW_ORDER_NOT_OWNED'],
    [F, F, T, T, 'REVIEW_ORDER_NOT_OWNED'],
    [F, F, T, F, 'REVIEW_ORDER_NOT_OWNED'],
    [F, F, F, T, 'REVIEW_ORDER_NOT_OWNED'],
    [F, F, F, F, 'REVIEW_ORDER_NOT_OWNED'],
  ] as const)(
    'O=%s D=%s R=%s U=%s → %s',
    (
      ownsOrderItem,
      orderDelivered,
      lineNotRefunded,
      noPriorProductReview,
      code
    ) => {
      const verdict = evaluateReviewEligibility({
        ownsOrderItem,
        orderDelivered,
        lineNotRefunded,
        noPriorProductReview,
      });
      expect(verdict.code).toBe(code);
      expect(verdict.allowed).toBe(code === 'REVIEW_ALLOWED');
    }
  );
});

describe('ReviewModerationGate (T1.2, 8 rows and the transitions)', () => {
  const base = { status: 'PENDING', action: 'APPROVE' } as const;
  const rejection = {
    status: 'PENDING',
    action: 'REJECT',
    rejectionCode: 'SPAM',
  } as const;

  it.each([
    [true, base, true, 'REVIEW_MODERATION_APPLIED'],
    [true, rejection, true, 'REVIEW_MODERATION_APPLIED'],
    [
      true,
      { ...rejection, rejectionCode: undefined },
      true,
      'REVIEW_REASON_REQUIRED',
    ],
    [
      true,
      { status: 'PUBLISHED', action: 'APPROVE' },
      false,
      'REVIEW_INVALID_TRANSITION',
    ],
    [
      true,
      { status: 'REJECTED', action: 'REJECT', rejectionCode: undefined },
      false,
      'REVIEW_INVALID_TRANSITION',
    ],
    [false, base, true, 'REVIEW_MODERATION_FORBIDDEN'],
    [
      false,
      { status: 'PUBLISHED', action: 'APPROVE' },
      false,
      'REVIEW_MODERATION_FORBIDDEN',
    ],
    [
      false,
      { ...rejection, rejectionCode: undefined },
      false,
      'REVIEW_MODERATION_FORBIDDEN',
    ],
  ] as const)('P=%s %j → %s', (hasModeratePerm, facts, _valid, code) => {
    const verdict = evaluateReviewModeration({ hasModeratePerm, ...facts });
    expect(verdict.code).toBe(code);
    expect(verdict.allowed).toBe(code === 'REVIEW_MODERATION_APPLIED');
    expect(verdict.next === null).toBe(!verdict.allowed);
  });

  it.each([
    ['APPROVE', 'PENDING', 'PUBLISHED'],
    ['REJECT', 'PENDING', 'REJECTED'],
    ['HIDE', 'PUBLISHED', 'HIDDEN'],
    ['RESTORE', 'HIDDEN', 'PUBLISHED'],
  ] as const)('%s takes %s to %s', (action, status, next) => {
    expect(
      evaluateReviewModeration({
        hasModeratePerm: true,
        status,
        action,
        rejectionCode: 'SPAM',
      }).next
    ).toBe(next);
  });

  it('takes only a code of the closed catalog, and a note with OTHER', () => {
    const reject = (rejectionCode?: string, rejectionReason?: string) =>
      evaluateReviewModeration({
        hasModeratePerm: true,
        status: 'PENDING',
        action: 'REJECT',
        rejectionCode,
        rejectionReason,
      }).code;
    for (const code of REJECTION_CODES.filter((c) => c !== 'OTHER')) {
      expect(reject(code)).toBe('REVIEW_MODERATION_APPLIED');
    }
    expect(reject('TOO_LOW')).toBe('REVIEW_REASON_REQUIRED');
    expect(reject('OTHER')).toBe('REVIEW_REASON_REQUIRED');
    expect(reject('OTHER', '   ')).toBe('REVIEW_REASON_REQUIRED');
    expect(reject('OTHER', 'Habla de otro producto')).toBe(
      'REVIEW_MODERATION_APPLIED'
    );
  });
});

describe('validateReviewText (T2.2)', () => {
  const body = 'Cumple lo que promete y llegó a tiempo';

  it('accepts plain text, with accents, numbers and punctuation', () => {
    expect(validateReviewText('Muy buena', body)).toEqual({ ok: true });
    expect(
      validateReviewText(
        '¡Excelente 10/10!',
        'Pesa 1.5 kg y aguantó -5 °C, ¿qué más pedir?'
      )
    ).toEqual({ ok: true });
  });

  it('refuses a title or body outside its length', () => {
    for (const [title, text] of [
      ['ab', body],
      ['  a ', body],
      ['x'.repeat(121), body],
      ['Muy buena', 'corto'],
      ['Muy buena', 'x'.repeat(2001)],
    ]) {
      expect(validateReviewText(title, text)).toEqual({
        ok: false,
        code: 'REVIEW_TEXT_LENGTH',
      });
    }
    expect(validateReviewText('x'.repeat(120), 'x'.repeat(2000))).toEqual({
      ok: true,
    });
  });

  it.each([
    '<b>negrita</b> en el texto de la reseña',
    'Mira <script>alert(1)</script> esto',
    'visita http://sitio.example para ver',
    'visita https://sitio.example para ver',
    'visita ftp://sitio.example para ver',
    'visita //sitio.example para ver',
    'escríbeme a mailto:alguien@example.com por favor',
    'entra a www.sitio.example hoy mismo',
    'compra en ejemplo.com que es más barato',
    'compra en bit.ly/abc que es más barato',
    'sirve.Excelente producto de verdad',
  ])('refuses %s', (text) => {
    expect(validateReviewText('Muy buena', text)).toEqual({
      ok: false,
      code: 'REVIEW_TEXT_NOT_PLAIN',
    });
    expect(validateReviewText(text.slice(0, 40), body)).toEqual({
      ok: false,
      code: 'REVIEW_TEXT_NOT_PLAIN',
    });
  });
});

describe('roundReviewAverage (T1.3 V)', () => {
  it('rounds to one decimal and is 0 without reviews', () => {
    expect(roundReviewAverage(0, 0)).toBeCloseTo(0, 5);
    expect(roundReviewAverage(14, 3)).toBeCloseTo(4.7, 5);
    expect(roundReviewAverage(5, 1)).toBeCloseTo(5, 5);
    expect(roundReviewAverage(9, 2)).toBeCloseTo(4.5, 5);
    expect(roundReviewAverage(13, 3)).toBeCloseTo(4.3, 5);
  });
});

describe('formatReviewerDisplayName', () => {
  it('shows the first name and the initial of the last one', () => {
    expect(formatReviewerDisplayName('Ana Karen Flores')).toBe('Ana F.');
    expect(formatReviewerDisplayName('  ana   pérez ')).toBe('ana P.');
    expect(formatReviewerDisplayName('Ana')).toBe('Ana');
    expect(formatReviewerDisplayName('   ')).toBe('');
  });
});
