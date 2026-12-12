// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import type { OrderDetail } from '@/lib/account/orderTypes';
import { resolveOrderReview } from '@/lib/api/fulfillmentClient';
import { OrderReviewResolution } from './OrderReviewResolution';

vi.mock('@/lib/api/fulfillmentClient', () => ({ resolveOrderReview: vi.fn() }));

const resolve = vi.mocked(resolveOrderReview);
const t = getMessages('es-MX').account.fulfillment;
const NUMBER = 'YEK-2026-AB12CD34';
const NOTE = 'Pago confirmado en Stripe';
const DONE_PAID = `Listo. El pedido ${NUMBER} quedó «Pagado», se descontó el inventario y se avisó al comprador.`;

const order = (status: OrderDetail['status'] = 'NEEDS_REVIEW') =>
  ({ orderNumber: NUMBER, status }) as OrderDetail;
const paid = {
  ok: true as const,
  data: { orderNumber: NUMBER, status: 'PAID' as const, fulfillment: null },
};
const prepared = {
  ok: true as const,
  data: {
    orderNumber: NUMBER,
    status: 'NEEDS_REVIEW' as const,
    returnId: 42,
    refundMxnCents: 20000,
  },
};
const no = (reason: string) => ({ ok: false as const, reason }) as never;

function show(
  current = order(),
  { canPrepareRefund = true, locale = 'es-MX' as Locale } = {}
) {
  const onDone = vi.fn();
  const texts = getMessages(locale).account;
  const view = render(
    <OrderReviewResolution
      order={current}
      texts={texts.fulfillment}
      exampleLabel={texts.exampleLabel}
      canPrepareRefund={canPrepareRefund}
      onDone={onDone}
    />
  );
  return { onDone, view };
}

const button = (name: string) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText(t.review.noteLabel), {
    target: { value },
  });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('an operator settles an order in review (FC 086 F2)', () => {
  it.each(['PAID', 'PENDING_PAYMENT', 'CANCELLED'] as const)(
    'an order %s shows nothing',
    (status) => {
      const { view } = show(order(status));
      expect(view.container.innerHTML).toBe('');
    }
  );

  it('waits for a note of five characters before either decision', () => {
    show();
    expect(button(t.review.approvePaid).disabled).toBe(true);
    expect(button(t.review.prepareRefund).disabled).toBe(true);
    type('  ok  ');
    expect(button(t.review.approvePaid).disabled).toBe(true);
    type(NOTE);
    expect(button(t.review.approvePaid).disabled).toBe(false);
    expect(button(t.review.prepareRefund).disabled).toBe(false);
  });

  it('without returns:prepare offers only the approval', () => {
    show(order(), { canPrepareRefund: false });
    expect(
      screen.queryByRole('button', { name: t.review.prepareRefund })
    ).toBeNull();
    expect(button(t.review.approvePaid)).toBeTruthy();
  });

  it('approves as paid with the trimmed note, says so and asks for the order again', async () => {
    resolve.mockResolvedValue(paid);
    const { onDone, view } = show();
    type(`  ${NOTE}  `);
    fireEvent.click(button(t.review.approvePaid));
    await screen.findByText(DONE_PAID);
    expect(resolve).toHaveBeenCalledWith(
      NUMBER,
      { resolution: 'approve_paid', note: NOTE },
      expect.any(String)
    );
    expect(onDone).toHaveBeenCalledTimes(1);
    // Read again as PAID: the confirmation stays, the form goes.
    view.rerender(
      <OrderReviewResolution
        order={order('PAID')}
        texts={t}
        exampleLabel="Ejemplo"
        canPrepareRefund
        onDone={onDone}
      />
    );
    expect(screen.getByText(DONE_PAID)).toBeTruthy();
    // Only the notice's own close button is left.
    expect(screen.getAllByRole('button')).toEqual([
      screen.getByRole('button', { name: t.dismiss }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    // Closed, and the order no longer in review: nothing is left to show.
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('prepares the refund and names the return that a second operator confirms', async () => {
    resolve.mockResolvedValue(prepared);
    const { onDone } = show();
    type(NOTE);
    fireEvent.click(button(t.review.prepareRefund));
    await screen.findByText(
      `Listo. El reembolso del pedido ${NUMBER} quedó preparado en Devoluciones (#42) para que un segundo operador lo confirme y ejecute.`
    );
    expect(resolve.mock.calls[0][1]).toEqual({
      resolution: 'prepare_refund',
      note: NOTE,
    });
    expect(onDone).toHaveBeenCalled();
  });

  it('a retry of one decision reuses its key; the other decision has its own; a new one after success', async () => {
    resolve
      .mockResolvedValueOnce(no('INSUFFICIENT_STOCK'))
      .mockResolvedValueOnce(no('weird'))
      .mockResolvedValueOnce(prepared)
      .mockResolvedValueOnce(no('REVIEW_REFUND_ALREADY_PREPARED'));
    const { onDone } = show();
    type(NOTE);
    fireEvent.click(button(t.review.approvePaid));
    await screen.findByText(t.errors.INSUFFICIENT_STOCK);
    fireEvent.click(button(t.review.approvePaid));
    await screen.findByText(t.errors.unknown);
    fireEvent.click(button(t.review.prepareRefund));
    await screen.findByText(/#42/);
    fireEvent.click(button(t.review.prepareRefund));
    await screen.findByText(t.errors.REVIEW_REFUND_ALREADY_PREPARED);
    const keys = resolve.mock.calls.map((call) => call[2]);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[2]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('is busy and blocked while a decision runs', async () => {
    const pending = Promise.withResolvers<typeof paid>();
    resolve.mockReturnValue(pending.promise);
    show();
    type(NOTE);
    fireEvent.click(button(t.review.approvePaid));
    const working = await screen.findByRole('button', { name: t.working });
    expect(working.getAttribute('aria-busy')).toBe('true');
    expect(
      screen.getByText(`Guardando la decisión sobre el pedido ${NUMBER}…`)
    ).toBeTruthy();
    expect(button(t.review.prepareRefund).disabled).toBe(true);
    expect(button(t.review.prepareRefund).getAttribute('aria-busy')).toBe(
      'false'
    );
    pending.resolve(paid);
    await waitFor(() => expect(screen.getByText(DONE_PAID)).toBeTruthy());
  });

  it('the refund button shows its own progress', async () => {
    const pending = Promise.withResolvers<typeof prepared>();
    resolve.mockReturnValue(pending.promise);
    show();
    type(NOTE);
    fireEvent.click(button(t.review.prepareRefund));
    const working = await screen.findByRole('button', { name: t.working });
    expect(working.getAttribute('aria-busy')).toBe('true');
    pending.resolve(prepared);
    await screen.findByText(/#42/);
  });

  it('speaks English in the English page', () => {
    show(order(), { locale: 'en' });
    const english = getMessages('en').account.fulfillment.review;
    expect(screen.getByRole('heading', { name: english.title })).toBeTruthy();
  });
});
