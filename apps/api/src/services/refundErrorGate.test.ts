import { describe, expect, it } from 'vitest';
import { classifyRefundProcessorFailure } from './refundErrorGate';

/**
 * T1.1 · ProcessorRefused ⟺ A ∧ ¬P ∧ ¬S, through the classifier: a refusal of the key wins
 * (A ∧ P, with or without S), a 5xx or no answer is «unavailable» (A ∧ ¬P ∧ S, ¬A), and only
 * A ∧ ¬P ∧ ¬S is the processor's refusal. ¬A forces P and S false: with no answer there is no
 * status nor type to read.
 */
describe('classifyRefundProcessorFailure (FC 109 T1.1)', () => {
  const detail = (
    httpStatus: number | null,
    type: string | null = null,
    code: string | null = null
  ) => ({ httpStatus, type, code, param: null });

  it.each([
    ['no answer', detail(null), 'REFUND_PROCESSOR_UNAVAILABLE'],
    ['no detail at all', null, 'REFUND_PROCESSOR_UNAVAILABLE'],
    ['a 5xx', detail(500, 'api_error'), 'REFUND_PROCESSOR_UNAVAILABLE'],
    ['a 401', detail(401), 'REFUND_PROCESSOR_PERMISSION_DENIED'],
    [
      'a refusal of the key that comes with a 5xx',
      detail(500, 'authentication_error'),
      'REFUND_PROCESSOR_PERMISSION_DENIED',
    ],
    [
      'a 403 of a restricted key',
      detail(403, 'invalid_request_error'),
      'REFUND_PROCESSOR_PERMISSION_DENIED',
    ],
    [
      'an authentication error',
      detail(400, 'authentication_error'),
      'REFUND_PROCESSOR_PERMISSION_DENIED',
    ],
    [
      'a permission code with another status',
      detail(402, 'card_error', 'permission_error'),
      'REFUND_PROCESSOR_PERMISSION_DENIED',
    ],
    [
      'an expired key',
      detail(400, 'invalid_request_error', 'api_key_expired'),
      'REFUND_PROCESSOR_PERMISSION_DENIED',
    ],
    [
      'a plain refusal',
      detail(400, 'invalid_request_error', 'charge_already_refunded'),
      'REFUND_PROCESSOR_ERROR',
    ],
    ['a 402', detail(402, 'card_error'), 'REFUND_PROCESSOR_ERROR'],
  ])('classifies %s', (_name, given, code) => {
    expect(classifyRefundProcessorFailure(given)).toBe(code);
  });
});
