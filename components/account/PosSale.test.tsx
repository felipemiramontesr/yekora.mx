// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { listCounterProducts, readReceipt, sell } from '@/lib/api/posClient';
import { EMPTY_SALE, PosSale, type SaleDraft } from './PosSale';

vi.mock('@/lib/api/posClient', () => ({
  listCounterProducts: vi.fn(),
  sell: vi.fn(),
  readReceipt: vi.fn(),
}));

const t = getMessages('es-MX').account.pos;
const PACK = {
  sku: 'PACK',
  nameEs: 'Mochila',
  nameEn: 'Backpack',
  priceMxnCents: 116000,
  available: 3,
};
/** A sale half made: one backpack and the cash already typed. */
const HALF: SaleDraft = {
  ...EMPTY_SALE,
  products: [PACK],
  cart: [{ product: PACK, quantity: 1 }],
  payment: { ...EMPTY_SALE.payment, tendered: '1200' },
};

/** What the part above decides: whether the request goes out, and the draft it keeps. */
const onSend = vi.fn((work: () => Promise<void>) => void work());

/** Whoever holds the draft, as the till does. */
function Holder({
  from,
  busy = false,
}: Readonly<{ from: SaleDraft; busy?: boolean }>) {
  const [draft, setDraft] = useState(from);
  return (
    <PosSale
      texts={t}
      locale="es-MX"
      store={7}
      draft={draft}
      onDraft={setDraft}
      busy={busy}
      onSend={onSend}
    />
  );
}

const button = (name: string) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
const charge = () =>
  fireEvent.submit(screen.getByRole('form', { name: t.chargeTitle }));

beforeEach(() => {
  vi.mocked(sell).mockResolvedValue({
    ok: true,
    data: {
      orderNumber: 'YEK-2026-AAAA0001',
      method: 'POS_CASH',
      totalMxnCents: 116000,
      changeMxnCents: 4000,
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PosSale (FC 146)', () => {
  it('shows the draft it is given, so a half-made sale is there on coming back (T2.3)', () => {
    render(<Holder from={HALF} />);
    expect(screen.getByLabelText<HTMLInputElement>(t.tendered).value).toBe(
      '1200'
    );
    expect(screen.getByText(/1 × Mochila/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.newSale })).toBeNull();
  });

  it('asks the part above to send, and sends nothing when it refuses (T1.5)', () => {
    onSend.mockImplementationOnce(() => undefined);
    render(<Holder from={HALF} />);
    charge();
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(sell).not.toHaveBeenCalled();
  });

  it('locks the cart and the charge while any request is on its way (T1.5)', () => {
    render(<Holder from={HALF} busy />);
    expect(button(t.charging).disabled).toBe(true);
    expect(button(`${t.add}: PACK`).disabled).toBe(true);
    expect(button(`${t.remove}: PACK`).disabled).toBe(true);
  });

  it('leaves the receipt and a clean cart, and «Nueva venta» goes back to the search', async () => {
    render(<Holder from={{ ...HALF, search: 'mochila' }} />);
    charge();
    const next = await screen.findByRole('button', { name: t.newSale });
    expect(sell).toHaveBeenCalledWith({
      items: [{ sku: 'PACK', quantity: 1 }],
      payment: { method: 'POS_CASH', tenderedMxnCents: 120000 },
      locationId: 7,
    });
    expect(screen.queryByRole('form', { name: t.chargeTitle })).toBeNull();
    expect(button(t.showReceipt)).toBeTruthy();
    expect(readReceipt).not.toHaveBeenCalled();
    fireEvent.click(next);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: t.newSale })).toBeNull()
    );
    const search = screen.getByLabelText<HTMLInputElement>(t.search);
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe('');
    expect(listCounterProducts).not.toHaveBeenCalled();
  });

  it('lists a family in one line, sells the size chosen and takes a scanned box at once (FC 148 F4)', async () => {
    const shoe = (size: string, valueId: number, available: number) => ({
      ...PACK,
      sku: `TENIS-${size}`,
      nameEs: `Tenis — ${size}`,
      nameEn: `Shoe — ${size}`,
      available,
      barcode: `750${valueId}`,
      family: { id: 9, nameEs: 'Tenis', nameEn: 'Shoe' },
      values: [
        {
          axisId: 1,
          axisEs: 'Talla',
          axisEn: 'Size',
          valueId,
          valueEs: size,
          valueEn: size,
          position: valueId,
        },
      ],
    });
    const SHOES = [shoe('25', 1, 2), shoe('26', 2, 0)];
    vi.mocked(listCounterProducts).mockResolvedValue({
      ok: true,
      data: { items: SHOES },
    });
    render(<Holder from={EMPTY_SALE} />);
    const search = (words: string) => {
      fireEvent.change(screen.getByLabelText(t.search), {
        target: { value: words },
      });
      fireEvent.submit(screen.getByRole('form', { name: t.searchTitle }));
    };
    search('tenis');
    fireEvent.click(
      await screen.findByRole('radio', { name: `26 ${t.variants.soldOut}` })
    );
    expect(button(`${t.add}: TENIS-26`).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: '25' }));
    fireEvent.click(button(`${t.add}: TENIS-25`));
    expect(screen.getByText(/1 × Tenis — 25/)).toBeTruthy();
    search('7501');
    await waitFor(() => expect(screen.queryByRole('radio')).toBeNull());
    fireEvent.click(button(`${t.add}: TENIS-25`));
    expect(screen.getByText(/2 × Tenis — 25/)).toBeTruthy();
  });
});
