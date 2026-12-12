// @vitest-environment jsdom
/**
 * FC 094 F2 evidence of the form of a review (T2.2): it asks for stars, title and opinion with the
 * counter and the link to the policy; a new review goes to the API by order line and an edit by
 * review id; the refusal of the API is said by its code; closing it sends nothing.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import * as client from '@/lib/api/reviewsClient';
import { OrderReviewForm, type ReviewTarget } from './OrderReviewForm';

vi.mock('@/lib/api/reviewsClient');

const api = vi.mocked(client);
const { account } = getMessages('es-MX');
const t = account.reviews;
const OWN = {
  id: 7,
  slug: 'tienda',
  rating: 3,
  title: 'Regular',
  body: 'Podría ser mejor en vía larga',
  status: 'PUBLISHED' as const,
  rejectionCode: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  editableUntil: '2026-12-31T10:00:00.000Z',
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show(target: ReviewTarget) {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  render(
    <OrderReviewForm
      texts={t}
      exampleLabel={account.exampleLabel}
      locale="es-MX"
      target={target}
      productName="Tienda de expedición"
      onSaved={onSaved}
      onCancel={onCancel}
    />
  );
  return { onSaved, onCancel };
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fillIn = () => {
  type(t.form.ratingLabel, '4');
  type(t.form.titleLabel, '  Ligera y firme ');
  type(t.form.bodyLabel, ' Aguantó un trekking de tres días ');
};
const send = () =>
  fireEvent.click(screen.getByRole('button', { name: t.form.submit }));

describe('writing a new review', () => {
  it('sends the trimmed text for the order line and tells the page it was kept', async () => {
    api.createReview.mockResolvedValue({
      ok: true,
      data: { id: 9, status: 'PENDING' },
    });
    const { onSaved } = show({ kind: 'create', orderItemId: 5 });
    expect(
      screen.getByRole('heading', { name: 'Tienda de expedición' })
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: t.form.policyLink })
    ).toHaveProperty(
      'href',
      expect.stringContaining('/terminos/#politica-de-resenas')
    );
    fillIn();
    expect(screen.getByText('34 de 2000')).toBeTruthy();
    send();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('create'));
    expect(api.createReview).toHaveBeenCalledWith(5, {
      rating: 4,
      title: 'Ligera y firme',
      body: 'Aguantó un trekking de tres días',
    });
  });

  it('asks for the stars before sending anything', () => {
    show({ kind: 'create', orderItemId: 5 });
    type(t.form.titleLabel, 'Ligera y firme');
    send();
    expect(screen.getByRole('alert').textContent).toBe(t.form.ratingRequired);
    expect(api.createReview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['REVIEW_TEXT_NOT_PLAIN', t.form.errors.REVIEW_TEXT_NOT_PLAIN],
    [
      'REVIEW_PRODUCT_ALREADY_REVIEWED',
      t.form.errors.REVIEW_PRODUCT_ALREADY_REVIEWED,
    ],
    ['server', t.form.errors.unknown],
  ] as const)(
    'says %s by its own words and keeps the form',
    async (reason, text) => {
      api.createReview.mockResolvedValue({ ok: false, reason });
      const { onSaved } = show({ kind: 'create', orderItemId: 5 });
      fillIn();
      send();
      await screen.findByText(text);
      expect(onSaved).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: t.form.submit })).toBeTruthy();
    }
  );

  it('closes without sending', () => {
    const { onCancel } = show({ kind: 'create', orderItemId: 5 });
    fireEvent.click(screen.getByRole('button', { name: t.form.cancel }));
    expect(onCancel).toHaveBeenCalled();
    expect(api.createReview).not.toHaveBeenCalled();
  });
});

describe('editing a review', () => {
  it('starts from what the account wrote and sends the edit by review id', async () => {
    api.editReview.mockResolvedValue({
      ok: true,
      data: { id: 7, status: 'PENDING' },
    });
    const { onSaved } = show({ kind: 'edit', review: OWN });
    expect(screen.getByLabelText(t.form.titleLabel)).toHaveProperty(
      'value',
      'Regular'
    );
    expect(screen.getByLabelText(t.form.ratingLabel)).toHaveProperty(
      'value',
      '3'
    );
    type(t.form.titleLabel, 'Mejor de lo que pensaba');
    send();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('edit'));
    expect(api.editReview).toHaveBeenCalledWith(7, {
      rating: 3,
      title: 'Mejor de lo que pensaba',
      body: 'Podría ser mejor en vía larga',
    });
  });

  it('shows the button as sending while the API answers', async () => {
    const gate = Promise.withResolvers<never>();
    api.editReview.mockReturnValue(gate.promise);
    show({ kind: 'edit', review: OWN });
    send();
    expect(
      (await screen.findByRole('button', { name: t.form.saving })).hasAttribute(
        'disabled'
      )
    ).toBe(true);
    // The notice names the product whose review is on its way.
    expect(
      screen.getByText(
        t.form.savingNotice.replace('{product}', 'Tienda de expedición')
      )
    ).toBeTruthy();
    gate.resolve({ ok: true, data: { id: 7, status: 'PENDING' } } as never);
    await waitFor(() => expect(screen.queryByText(t.form.saving)).toBeNull());
  });
});
