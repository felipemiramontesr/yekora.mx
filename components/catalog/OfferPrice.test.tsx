// @vitest-environment jsdom
/**
 * FC 085 T2.8 evidence of the price of the store: the badge and the regular price struck through
 * while an offer is in force.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { getMessages } from '@/app/i18n';
import { OfferPrice } from './OfferPrice';

const es = getMessages('es-MX').catalog;
const en = getMessages('en').catalog;
const REGULAR = {
  priceMxnCents: 185000,
  priceUsdCents: 10000,
  regularPriceMxnCents: null,
};
const OFFER = {
  priceMxnCents: 149000,
  priceUsdCents: 8054,
  regularPriceMxnCents: 185000,
};

afterEach(cleanup);

describe('a price of the store (FC 085 T2.8)', () => {
  it('shows the badge and the regular price struck through while on offer', () => {
    render(<OfferPrice shown={OFFER} locale="es-MX" messages={es} />);
    expect(screen.getByText(es.offer.badge)).toBeTruthy();
    const struck = screen.getByText('Precio regular $1,850.00 MXN');
    expect(struck.tagName).toBe('S');
    expect(screen.getByText(/\$1,490\.00 MXN/)).toBeTruthy();
    expect(screen.queryByText(/USD/)).toBeNull();
  });

  it('shows the price alone without an offer, and the USD reference in English', () => {
    render(<OfferPrice shown={REGULAR} locale="en" messages={en} large />);
    expect(screen.queryByText(en.offer.badge)).toBeNull();
    expect(screen.getByText(/≈|USD/)).toBeTruthy();
  });
});
