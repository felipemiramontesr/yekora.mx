import { describe, expect, it } from 'vitest';
import { classifyRefundProcessorFailure } from './refundErrorGate';

describe('the eight rows of T1.1 (ProcessorRefused ⟺ A ∧ ¬P ∧ ¬S)', () => {
  /**
   * A detail for one row: P from `authentication_error` (so P and S can hold together), S from a
   * 5xx; A is the absence of a network failure.
   */
  const row = (permission: boolean, serverError: boolean) => ({
    httpStatus: serverError ? 500 : 400,
    type: permission ? 'authentication_error' : 'invalid_request_error',
    code: null,
    param: null,
  });

  it.each([
    [true, true, true, 'REFUND_PROCESSOR_PERMISSION_DENIED'],
    [true, true, false, 'REFUND_PROCESSOR_PERMISSION_DENIED'],
    [true, false, true, 'REFUND_PROCESSOR_UNAVAILABLE'],
    [true, false, false, 'REFUND_PROCESSOR_ERROR'],
    [false, true, true, 'REFUND_PROCESSOR_UNAVAILABLE'],
    [false, true, false, 'REFUND_PROCESSOR_UNAVAILABLE'],
    [false, false, true, 'REFUND_PROCESSOR_UNAVAILABLE'],
    [false, false, false, 'REFUND_PROCESSOR_UNAVAILABLE'],
  ] as const)(
    'A=%s P=%s S=%s → %s',
    (answered, permission, serverError, code) => {
      expect(
        classifyRefundProcessorFailure(row(permission, serverError), !answered)
      ).toBe(code);
    }
  );
});

describe('classifyRefundProcessorFailure (FC 109 T1.1)', () => {
  const detail = (
    httpStatus: number | null,
    type: string | null = null,
    code: string | null = null
  ) => ({ httpStatus, type, code, param: null });

  it.each([
    ['no detail at all', null, 'REFUND_PROCESSOR_UNAVAILABLE'],
    ['a detail without a status', detail(null), 'REFUND_PROCESSOR_UNAVAILABLE'],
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
    expect(classifyRefundProcessorFailure(given, false)).toBe(code);
  });

  it.each([
    ['a timeout', 'timeout'],
    ['an unreachable processor', 'unreachable'],
  ])('calls %s unavailable', (_name, code) => {
    expect(
      classifyRefundProcessorFailure(
        { httpStatus: null, type: 'network_error', code, param: null },
        true
      )
    ).toBe('REFUND_PROCESSOR_UNAVAILABLE');
  });
});
