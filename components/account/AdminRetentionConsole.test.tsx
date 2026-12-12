// @vitest-environment jsdom
/**
 * FC 095 F2 evidence of the retention console (T2.5): the preview of the orders past their term,
 * the legal hold of one order and the permanent purge, which stays off until the owner ticks that
 * a recent backup exists; each answer and each refusal is said, and the preview is read again
 * after every change.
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
import * as client from '@/lib/api/retentionClient';
import { AdminRetentionConsole } from './AdminRetentionConsole';

vi.mock('@/lib/api/retentionClient');

const api = vi.mocked(client);
const { account } = getMessages('es-MX');
const t = account.retention;
const NUMBER = 'YEK-2015-ABCD1234';
const PREVIEW = {
  cutoff: '2026-01-01T06:00:00.000Z',
  count: 2,
  oldest: '2015-03-01T12:00:00.000Z',
  newest: '2015-04-01T12:00:00.000Z',
  orderNumbers: [NUMBER, 'YEK-2015-ZZZZ9999'],
};
const EMPTY = {
  cutoff: '2026-01-01T06:00:00.000Z',
  count: 0,
  oldest: null,
  newest: null,
  orderNumbers: [],
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const show = (preview: object = PREVIEW) => {
  api.previewRetention.mockResolvedValue({
    ok: true as const,
    data: preview as client.RetentionPreview,
  });
  return render(
    <AdminRetentionConsole
      texts={t}
      exampleLabel={account.exampleLabel}
      locale="es-MX"
    />
  );
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('the preview', () => {
  it('counts the orders past their term, says since when and lists their numbers', async () => {
    show();
    expect(screen.getByText(t.preview.loading)).toBeTruthy();
    await screen.findByText(NUMBER);
    expect(screen.getByText(t.preview.count).nextSibling?.textContent).toBe(
      '2'
    );
    expect(screen.getByText(t.preview.oldest)).toBeTruthy();
    expect(screen.getByText(t.preview.newest)).toBeTruthy();
    expect(screen.getByText(t.preview.cutoff)).toBeTruthy();
    expect(screen.getByText('YEK-2015-ZZZZ9999')).toBeTruthy();
  });

  it('leaves out a date the preview does not have', async () => {
    show({ ...PREVIEW, oldest: null, newest: null });
    await screen.findByText(NUMBER);
    expect(screen.queryByText(t.preview.oldest)).toBeNull();
    expect(screen.queryByText(t.preview.newest)).toBeNull();
    expect(screen.getByText(t.preview.cutoff)).toBeTruthy();
  });

  it('says so when nothing is past its term', async () => {
    show(EMPTY);
    await screen.findByText(t.preview.empty);
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('reads it again with its button', async () => {
    show();
    await screen.findByText(NUMBER);
    fireEvent.click(screen.getByRole('button', { name: t.preview.button }));
    await waitFor(() => expect(api.previewRetention).toHaveBeenCalledTimes(2));
  });

  it('says it failed and tries again on request', async () => {
    api.previewRetention
      .mockResolvedValueOnce({ ok: false as const, reason: 'timeout' })
      .mockResolvedValueOnce({
        ok: true as const,
        data: EMPTY as client.RetentionPreview,
      });
    render(
      <AdminRetentionConsole
        texts={t}
        exampleLabel={account.exampleLabel}
        locale="es-MX"
      />
    );
    await screen.findByText(new RegExp(t.preview.error));
    fireEvent.click(screen.getByRole('button', { name: t.preview.retry }));
    expect(await screen.findByText(t.preview.empty)).toBeTruthy();
  });
});

describe('the legal hold', () => {
  it('refuses a number that is not an order, and asks nothing', async () => {
    show();
    await screen.findByText(NUMBER);
    type(t.hold.fields.order.label, 'hola');
    fireEvent.click(screen.getByRole('button', { name: t.hold.set }));
    await screen.findByText(t.hold.orderInvalid);
    expect(api.setLegalHold).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t.hold.clear }));
    await waitFor(() =>
      expect(screen.getAllByText(t.hold.orderInvalid).length).toBeGreaterThan(0)
    );
    expect(api.setLegalHold).not.toHaveBeenCalled();
  });

  it('holds the order typed, with its reason, and reads the preview again', async () => {
    api.setLegalHold.mockResolvedValue({
      ok: true as const,
      data: { orderNumber: NUMBER, legalHold: true },
    });
    show();
    await screen.findByText(NUMBER);
    type(t.hold.fields.order.label, ` ${NUMBER.toLowerCase()} `);
    type(t.hold.fields.reason.label, ' Litigio abierto ');
    fireEvent.click(screen.getByRole('button', { name: t.hold.set }));
    // While the API answers, the notice names the order and the actions wait.
    expect(
      screen.getByText(t.hold.workingNotice.replace('{order}', NUMBER))
    ).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: t.hold.clear }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    const held = await screen.findByText(
      t.hold.held.replace('{order}', NUMBER)
    );
    // A hold is a record: the notice stays until the owner closes it.
    expect(held.closest('[data-notice]')?.getAttribute('data-notice')).toBe(
      'success'
    );
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(
      screen.queryByText(t.hold.held.replace('{order}', NUMBER))
    ).toBeNull();
    expect(api.setLegalHold).toHaveBeenCalledWith(
      NUMBER,
      true,
      'Litigio abierto'
    );
    expect(api.previewRetention).toHaveBeenCalledTimes(2);
  });

  it('lifts the hold of the order typed', async () => {
    api.setLegalHold.mockResolvedValue({
      ok: true as const,
      data: { orderNumber: NUMBER, legalHold: false },
    });
    show();
    await screen.findByText(NUMBER);
    type(t.hold.fields.order.label, NUMBER);
    fireEvent.click(screen.getByRole('button', { name: t.hold.clear }));
    await screen.findByText(t.hold.cleared.replace('{order}', NUMBER));
    expect(api.setLegalHold).toHaveBeenCalledWith(NUMBER, false, '');
  });

  it('says why a hold was refused, and what a failure it does not know says', async () => {
    api.setLegalHold
      .mockResolvedValueOnce({
        ok: false as const,
        reason: 'LEGAL_HOLD_REASON_REQUIRED',
      })
      .mockResolvedValueOnce({
        ok: false as const,
        reason: 'WHAT' as client.RetentionFailure,
      });
    show();
    await screen.findByText(NUMBER);
    type(t.hold.fields.order.label, NUMBER);
    fireEvent.click(screen.getByRole('button', { name: t.hold.set }));
    await screen.findByText(t.errors.LEGAL_HOLD_REASON_REQUIRED);
    fireEvent.click(screen.getByRole('button', { name: t.hold.set }));
    await screen.findByText(t.errors.unknown);
    expect(api.previewRetention).toHaveBeenCalledTimes(1);
  });
});

describe('the permanent purge', () => {
  const purgeButton = () =>
    screen.getByRole('button', {
      name: t.purge.button,
    }) as HTMLButtonElement;

  it('stays off until the owner confirms the backup', async () => {
    show();
    await screen.findByText(NUMBER);
    expect(purgeButton().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(t.purge.backup));
    expect(purgeButton().disabled).toBe(false);
    fireEvent.click(screen.getByLabelText(t.purge.backup));
    expect(purgeButton().disabled).toBe(true);
    expect(api.purgeRetention).not.toHaveBeenCalled();
  });

  it('erases with the confirmation, says how many went and reads the preview again', async () => {
    api.purgeRetention.mockResolvedValue({
      ok: true as const,
      data: { purged: 2 },
    });
    show();
    await screen.findByText(NUMBER);
    fireEvent.click(screen.getByLabelText(t.purge.backup));
    fireEvent.click(purgeButton());
    expect(screen.getByText(t.purge.workingNotice)).toBeTruthy();
    await screen.findByText(t.purge.done.replace('{count}', '2'));
    expect(api.purgeRetention).toHaveBeenCalledWith(true);
    expect(api.previewRetention).toHaveBeenCalledTimes(2);
    // The tick does not carry over to the next erasure.
    expect(purgeButton().disabled).toBe(true);
  });

  it('says so when nothing was erased', async () => {
    api.purgeRetention.mockResolvedValue({
      ok: true as const,
      data: { purged: 0 },
    });
    show();
    await screen.findByText(NUMBER);
    fireEvent.click(screen.getByLabelText(t.purge.backup));
    fireEvent.click(purgeButton());
    expect(await screen.findByText(t.purge.none)).toBeTruthy();
  });

  it('says why it was refused and keeps the tick', async () => {
    api.purgeRetention.mockResolvedValue({
      ok: false as const,
      reason: 'RETENTION_BACKUP_NOT_CONFIRMED',
    });
    show();
    await screen.findByText(NUMBER);
    fireEvent.click(screen.getByLabelText(t.purge.backup));
    fireEvent.click(purgeButton());
    const refused = await screen.findByText(
      t.errors.RETENTION_BACKUP_NOT_CONFIRMED
    );
    expect(refused.closest('[role="alert"]')).toBeTruthy();
    expect(
      (screen.getByLabelText(t.purge.backup) as HTMLInputElement).checked
    ).toBe(true);
    expect(api.previewRetention).toHaveBeenCalledTimes(1);
  });
});
