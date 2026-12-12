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
import { cancelAccountOrder } from '@/lib/api/accountClient';
import { OrderCancelAction } from './OrderCancelAction';

vi.mock('@/lib/api/accountClient', () => ({ cancelAccountOrder: vi.fn() }));

const cancel = vi.mocked(cancelAccountOrder);
const t = getMessages('es-MX').account.orders.cancel;
const NUMBER = 'YEK-2026-AB12CD34';
/** The confirmation, naming the order (FC 100 T1.2). */
const DONE = `Listo. El pedido ${NUMBER} quedó cancelado y te enviamos un correo de confirmación.`;

const order = (status: OrderDetail['status'] = 'PENDING_PAYMENT') =>
  ({ orderNumber: NUMBER, status }) as OrderDetail;
const cancelled = {
  ok: true as const,
  data: {
    orderNumber: NUMBER,
    status: 'CANCELLED' as const,
    fulfillment: null,
  },
};
const no = (reason: string) => ({ ok: false as const, reason }) as never;

function show(current = order(), onDone = vi.fn(), locale: Locale = 'es-MX') {
  const view = render(
    <OrderCancelAction
      order={current}
      texts={getMessages(locale).account.orders.cancel}
      onDone={onDone}
    />
  );
  return { onDone, view };
}

/** Opens the confirmation and confirms it. */
function confirm() {
  fireEvent.click(screen.getByRole('button', { name: t.button }));
  fireEvent.click(screen.getByRole('button', { name: t.confirm }));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the buyer cancels an order waiting for its payment (FC 086 F2)', () => {
  it.each(['PAID', 'EXPIRED', 'CANCELLED', 'NEEDS_REVIEW'] as const)(
    'an order %s offers nothing',
    (status) => {
      const { view } = show(order(status));
      expect(view.container.innerHTML).toBe('');
    }
  );

  it('asks inline before sending anything, and keeping the order sends nothing', () => {
    show();
    expect(screen.queryByText(/¿Seguro/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t.button }));
    expect(
      screen.getByText(
        `¿Seguro que deseas cancelar el pedido ${NUMBER}? Esta acción no se puede deshacer.`
      )
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.button })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t.keep }));
    expect(screen.getByRole('button', { name: t.button })).toBeTruthy();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('cancels with a key, says so and asks for the order again', async () => {
    cancel.mockResolvedValue(cancelled);
    const { onDone, view } = show();
    confirm();
    await screen.findByText(DONE);
    expect(cancel).toHaveBeenCalledWith(NUMBER, expect.any(String));
    expect(onDone).toHaveBeenCalledTimes(1);
    // The order read again is CANCELLED: the confirmation stays, without a button.
    view.rerender(
      <OrderCancelAction order={order('CANCELLED')} texts={t} onDone={onDone} />
    );
    expect(screen.getByText(DONE)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.button })).toBeNull();
    // It stays until closed: a number to keep (FC 100 O8); closing it leaves nothing.
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(view.container.innerHTML).toBe('');
  });

  it('names a refusal, keeps the order, and a retry reuses the same key', async () => {
    cancel.mockResolvedValueOnce(no('ORDER_PROCESSOR_CANCEL_REFUSED'));
    const { onDone } = show();
    confirm();
    expect((await screen.findByRole('alert')).textContent).toBe(
      t.errors.ORDER_PROCESSOR_CANCEL_REFUSED
    );
    cancel.mockResolvedValueOnce(no('server'));
    confirm();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(t.errors.unknown)
    );
    expect(cancel.mock.calls[1][1]).toBe(cancel.mock.calls[0][1]);
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is busy and blocked while the cancellation runs', async () => {
    const pending = Promise.withResolvers<typeof cancelled>();
    cancel.mockReturnValue(pending.promise);
    show();
    confirm();
    const working = await screen.findByRole('button', { name: t.working });
    expect(working.getAttribute('aria-busy')).toBe('true');
    expect((working as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: t.keep }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(
      `Cancelando el pedido ${NUMBER}…`
    );
    pending.resolve(cancelled);
    await screen.findByText(DONE);
  });

  it('speaks English in the English page', () => {
    show(order(), vi.fn(), 'en');
    const english = getMessages('en').account.orders.cancel;
    expect(screen.getByRole('button', { name: english.button })).toBeTruthy();
  });
});
