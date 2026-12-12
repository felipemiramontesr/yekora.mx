// @vitest-environment jsdom
/**
 * FC 099 F1 evidence of the tab «Mantenimiento» (T2.2): the state of the window with its end, who
 * opened it and what buyers read; the form that opens one, checked before it is sent and sent once
 * with its key; the button that closes it; and each refusal named.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { MaintenanceState } from '@/lib/account/maintenanceTypes';
import * as client from '@/lib/api/operationsClient';
import { AccountMaintenancePanel } from './AccountMaintenancePanel';

vi.mock('@/lib/api/operationsClient');

const api = vi.mocked(client);
const { account } = getMessages('es-MX');
const t = account.operations.maintenance;

const later = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000).toISOString();

const OFF: MaintenanceState = {
  active: false,
  reason: '',
  publicMessageEs: '',
  publicMessageEn: '',
  startedAt: null,
  endsAt: null,
  source: 'panel',
  updatedBy: null,
  updatedAt: null,
};
const on = (patch: Partial<MaintenanceState> = {}): MaintenanceState => ({
  active: true,
  reason: 'Cambio de precios',
  publicMessageEs: 'Volvemos pronto.',
  publicMessageEn: 'Back soon.',
  startedAt: new Date().toISOString(),
  endsAt: later(30),
  source: 'panel',
  updatedBy: 'Ana Admin',
  updatedAt: new Date().toISOString(),
  ...patch,
});

const ok = <T,>(data: T) => ({ ok: true as const, data });

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

const show = (state: MaintenanceState | null = OFF) => {
  api.readMaintenance.mockResolvedValue(
    state === null ? { ok: false, reason: 'offline' } : ok(state)
  );
  return render(
    <AccountMaintenancePanel
      texts={t}
      exampleLabel={account.exampleLabel}
      locale="es-MX"
      describe={(reason) => `No: ${reason}`}
    />
  );
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sentence = (template: string) => template.split(' {')[0];

describe('the state of the window', () => {
  it('says the store is open, and offers the form to open a window', async () => {
    show();
    expect(screen.getByText(t.loading)).toBeTruthy();
    await screen.findByText(t.off);
    expect(screen.getByRole('form', { name: t.enableTitle })).toBeTruthy();
    expect(screen.queryByRole('form', { name: t.disableTitle })).toBeNull();
  });

  it('says until when, how long is left, who opened it, why and what buyers read', async () => {
    show(on());
    await screen.findByText(sentence(t.on), { exact: false });
    expect(screen.getByText('Faltan 30 min.', { exact: false })).toBeTruthy();
    expect(
      screen.getByText('Lo activó Ana Admin desde el panel.')
    ).toBeTruthy();
    expect(screen.getByText('Motivo: Cambio de precios')).toBeTruthy();
    expect(
      screen.getByText(
        'Los compradores leen: «Volvemos pronto.» / «Back soon.»'
      )
    ).toBeTruthy();
    expect(screen.getByRole('form', { name: t.disableTitle })).toBeTruthy();
  });

  it('names a deploy, and someone of the team when the account is gone', async () => {
    show(on({ source: 'deploy', updatedBy: null }));
    expect(await screen.findByText(t.sources.deploy)).toBeTruthy();
    cleanup();
    show(on({ updatedBy: null }));
    expect(
      await screen.findByText('Lo activó alguien del equipo desde el panel.')
    ).toBeTruthy();
  });

  it('shows a window whose end passed as the store open', async () => {
    show(on({ endsAt: later(-1) }));
    expect(await screen.findByText(t.off)).toBeTruthy();
  });

  it('moves the countdown every thirty seconds and stops when the tab goes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = show(on({ endsAt: later(1) }));
    await screen.findByText('Faltan 1 min.', { exact: false });
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(await screen.findByText(t.off)).toBeTruthy();
    view.unmount();
  });

  it('says when the window cannot be read, and reads it again on request', async () => {
    show(null);
    await screen.findByText(t.error, { exact: false });
    api.readMaintenance.mockResolvedValue(ok(OFF));
    fireEvent.click(screen.getByRole('button', { name: t.retry }));
    await screen.findByText(t.off);
    expect(api.readMaintenance).toHaveBeenCalledTimes(2);
  });
});

describe('opening a window', () => {
  const fill = async () => {
    show();
    await screen.findByText(t.off);
    type(t.reason.label, ' Cambio de precios ');
    type(t.messageEs.label, 'Volvemos pronto.');
    type(t.messageEn.label, 'Back soon.');
    type(t.duration.label, '45');
    type(t.code.label, '123456');
  };

  it('checks every field before it sends anything', async () => {
    show();
    await screen.findByText(t.off);
    type(t.duration.label, '4');
    fireEvent.submit(screen.getByRole('form', { name: t.enableTitle }));
    for (const message of [
      t.reason.required,
      t.messageEs.required,
      t.messageEn.required,
      t.duration.invalid,
      t.code.invalid,
    ]) {
      expect(screen.getByText(message)).toBeTruthy();
    }
    type(t.duration.label, '241');
    fireEvent.submit(screen.getByRole('form', { name: t.enableTitle }));
    expect(screen.getByText(t.duration.invalid)).toBeTruthy();
    type(t.duration.label, 'x');
    fireEvent.submit(screen.getByRole('form', { name: t.enableTitle }));
    expect(screen.getByText(t.duration.invalid)).toBeTruthy();
    expect(api.enableMaintenance).not.toHaveBeenCalled();
  });

  it('sends the window once, trimmed, with its key, and shows the new state', async () => {
    api.enableMaintenance.mockResolvedValue(ok(on()));
    await fill();
    fireEvent.submit(screen.getByRole('form', { name: t.enableTitle }));
    expect(
      screen.getByText('Activando el mantenimiento por 45 min…')
    ).toBeTruthy();
    await screen.findByText(sentence(t.enabled), { exact: false });
    expect(api.enableMaintenance).toHaveBeenCalledWith(
      {
        reason: 'Cambio de precios',
        publicMessageEs: 'Volvemos pronto.',
        publicMessageEn: 'Back soon.',
        durationMinutes: 45,
        totpCode: '123456',
      },
      expect.stringMatching(/^[0-9a-f-]{36}$/)
    );
    expect(screen.getByRole('form', { name: t.disableTitle })).toBeTruthy();
  });

  it('names a refusal and keeps the form', async () => {
    api.enableMaintenance.mockResolvedValue({
      ok: false,
      reason: 'MAINT_TOTP_FAILED',
    });
    await fill();
    fireEvent.submit(screen.getByRole('form', { name: t.enableTitle }));
    await screen.findByText('No: MAINT_TOTP_FAILED');
    expect(screen.getByRole('form', { name: t.enableTitle })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText('No: MAINT_TOTP_FAILED')).toBeNull();
  });
});

describe('closing the window', () => {
  it('asks for the six digits, and closes it with them', async () => {
    api.disableMaintenance.mockResolvedValue(ok(OFF));
    show(on());
    const form = await screen.findByRole('form', { name: t.disableTitle });
    fireEvent.submit(form);
    expect(screen.getByText(t.code.invalid)).toBeTruthy();
    expect(api.disableMaintenance).not.toHaveBeenCalled();
    type(t.code.label, '654321');
    fireEvent.submit(form);
    await screen.findByText(t.disabled);
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.disabled)).toBeNull();
    expect(api.disableMaintenance).toHaveBeenCalledWith(
      '654321',
      expect.any(String)
    );
    await waitFor(() => expect(screen.getByText(t.off)).toBeTruthy());
  });
});

describe('a refused close', () => {
  it('names the refusal and keeps the window open', async () => {
    api.disableMaintenance.mockResolvedValue({
      ok: false,
      reason: 'MAINT_TOTP_FAILED',
    });
    show(on());
    const form = await screen.findByRole('form', { name: t.disableTitle });
    type(t.code.label, '000000');
    fireEvent.submit(form);
    expect(await screen.findByText('No: MAINT_TOTP_FAILED')).toBeTruthy();
    expect(screen.getByRole('form', { name: t.disableTitle })).toBeTruthy();
  });
});
