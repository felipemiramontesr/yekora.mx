// @vitest-environment jsdom
/**
 * FC 085 T2.7 evidence of the VAT helper of the product form: the price keeps its base and its
 * 16 % VAT in view, and a price written before VAT fills the net one without sending anything.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { getMessages } from '@/app/i18n';
import { fill } from '@/lib/catalog/format';
import { PriceWithVat } from './PriceWithVat';

const texts = getMessages('es-MX').account.catalog;
const words = texts.products.vatCalc;

afterEach(cleanup);

const show = (initialCents?: number) =>
  render(
    <form aria-label="producto">
      <PriceWithVat
        texts={texts}
        label={texts.products.priceMxn}
        initialCents={initialCents}
        locale="es-MX"
      />
    </form>
  );

describe('the price with its VAT (FC 085 T2.7)', () => {
  it('shows the base and the VAT of the price being edited, adding up to it', () => {
    show(116000);
    expect(
      screen.getByText(
        fill(words.breakdown, {
          base: '$1,000.00 MXN',
          tax: '$160.00 MXN',
          total: '$1,160.00 MXN',
        })
      )
    ).toBeTruthy();
  });

  it('shows nothing until a positive price is typed', () => {
    show();
    expect(screen.queryByText(/Desglose fiscal/)).toBeNull();
    fireEvent.change(screen.getByLabelText(texts.products.priceMxn), {
      target: { value: '0' },
    });
    expect(screen.queryByText(/Desglose fiscal/)).toBeNull();
  });

  it('fills the net price from one written before VAT, and only the price is sent', () => {
    show();
    const gross = screen.getByLabelText(words.grossLabel);
    fireEvent.change(gross, { target: { value: 'abc' } });
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.change(gross, { target: { value: '1000' } });
    fireEvent.click(
      screen.getByRole('button', {
        name: fill(words.applyGross, { net: '$1,160.00 MXN' }),
      })
    );
    const price = screen.getByLabelText(
      texts.products.priceMxn
    ) as HTMLInputElement;
    expect(price.value).toBe('1160.00');
    const sent = new FormData(
      screen.getByRole('form', { name: 'producto' }) as HTMLFormElement
    );
    expect([...sent.keys()]).toEqual(['price']);
  });
});
