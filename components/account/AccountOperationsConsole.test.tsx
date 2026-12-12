// @vitest-environment jsdom
/**
 * FC 099 F0 evidence of the operations console, tab «Pagos» (T2.2): the payments health in words,
 * never raw JSON; the approval waiting for its redeploy; the history by name; the FC 075 switch,
 * whose confirmation only the owner is offered; and the clean-up card of FC 098, informative and
 * shown in sandbox only.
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
import type { PaymentModeHistory } from '@/lib/account/paymentsBunkerTypes';
import type { PaymentsHealth } from '@/lib/account/paymentsHealthTypes';
import * as client from '@/lib/api/operationsClient';
import { AccountOperationsConsole } from './AccountOperationsConsole';

vi.mock('@/lib/api/operationsClient');

const api = vi.mocked(client);
const { account } = getMessages('es-MX');
const t = account.operations;
const CHALLENGE = 'a'.repeat(64);

const HEALTH: PaymentsHealth = {
  status: 'ok',
  mode: 'sandbox',
  processors: { stripe: 'ok', mercadoPago: 'unconfigured' },
};
const TICKET = {
  id: 2,
  targetMode: 'live' as const,
  status: 'CONSUMED' as const,
  reason: 'Apertura',
  requestedBy: 'Ana Admin',
  confirmedBy: 'Felipe Dueño',
  createdAt: '2026-12-10T17:00:00.000Z',
  expiresAt: '2026-12-10T17:10:00.000Z',
  consumedAt: '2026-12-10T17:05:00.000Z',
  approvalExpiresAt: '2026-12-11T17:05:00.000Z',
  activatedAt: null,
};
const HISTORY: PaymentModeHistory = {
  currentMode: 'sandbox',
  pendingDeployment: null,
  tickets: [],
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const ok = <T,>(data: T) => ({ ok: true as const, data });
const failed = { ok: false as const, reason: 'offline' as const };

const show = (
  options: {
    health?: PaymentsHealth | null;
    history?: PaymentModeHistory | null;
    isOwner?: boolean;
  } = {}
) => {
  const { health = HEALTH, history = HISTORY, isOwner = true } = options;
  api.readPaymentsHealth.mockResolvedValue(
    health === null ? failed : ok(health)
  );
  api.readModeHistory.mockResolvedValue(
    history === null ? failed : ok(history)
  );
  return render(
    <AccountOperationsConsole
      texts={t}
      exampleLabel={account.exampleLabel}
      locale="es-MX"
      isOwner={isOwner}
    />
  );
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('the health of the payments', () => {
  it('says the mode and each processor in words, with the moment of the reading', async () => {
    show();
    expect(screen.getByText(t.health.loading)).toBeTruthy();
    await screen.findByText(t.health.modeHint.sandbox);
    expect(screen.getByText(t.health.states.ok)).toBeTruthy();
    expect(screen.getByText(t.health.states.unconfigured)).toBeTruthy();
    expect(
      screen.getByText(t.health.checkedAt.replace(' {time}', ''), {
        exact: false,
      })
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain('"mode"');
    expect(screen.queryByText(t.health.degraded)).toBeNull();
  });

  it('warns when a configured processor did not answer, and checks again on request', async () => {
    show({
      health: {
        status: 'degraded',
        mode: 'live',
        processors: { stripe: 'unreachable', mercadoPago: 'ok' },
      },
    });
    await screen.findByText(t.health.degraded);
    expect(screen.getByText(t.health.states.unreachable)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.health.check }));
    await waitFor(() =>
      expect(api.readPaymentsHealth).toHaveBeenCalledTimes(2)
    );
  });

  it('says when it could not read the health, and retries', async () => {
    show({ health: null });
    await screen.findByText(t.health.error);
    fireEvent.click(screen.getByRole('button', { name: t.health.retry }));
    await waitFor(() =>
      expect(api.readPaymentsHealth).toHaveBeenCalledTimes(2)
    );
  });
});

describe('the history and the approval waiting', () => {
  it('says when no change was ever asked', async () => {
    show();
    expect(screen.getByText(t.history.loading)).toBeTruthy();
    await screen.findByText(t.history.empty);
    expect(screen.queryByText(t.pending.title)).toBeNull();
  });

  it('lists the tickets by name, and names the approval waiting for its redeploy', async () => {
    show({
      history: {
        currentMode: 'sandbox',
        pendingDeployment: {
          targetMode: 'live',
          approvalExpiresAt: '2026-12-11T17:05:00.000Z',
        },
        tickets: [
          TICKET,
          {
            ...TICKET,
            id: 1,
            status: 'CONSUMED',
            activatedAt: '2026-12-01T10:00:00.000Z',
          },
          {
            ...TICKET,
            id: 0,
            status: 'EXPIRED',
            confirmedBy: null,
            consumedAt: null,
            approvalExpiresAt: null,
          },
        ],
      },
    });
    await screen.findByRole('heading', { name: t.pending.title });
    expect(screen.getByText(t.history.caption)).toBeTruthy();
    expect(screen.getAllByText('Ana Admin')).toHaveLength(3);
    expect(screen.getAllByText('Felipe Dueño')).toHaveLength(2);
    expect(screen.getByText(t.history.notActivated)).toBeTruthy();
    expect(
      screen.getByText(t.history.activated.replace(' {date}', ''), {
        exact: false,
      })
    ).toBeTruthy();
    expect(screen.getByText(t.history.statuses.EXPIRED)).toBeTruthy();
    expect(screen.getByText(t.history.none)).toBeTruthy();
  });

  it('says when it could not read the history, and still offers the switch by the health', async () => {
    show({ history: null });
    await screen.findByText(t.history.error);
    expect(
      await screen.findByRole('heading', { name: t.switch.title })
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: t.purge.title })).toBeTruthy();
  });

  it('offers no switch when neither the history nor the health answered', async () => {
    show({ health: null, history: null });
    await screen.findByText(t.history.error);
    expect(screen.queryByRole('heading', { name: t.switch.title })).toBeNull();
    expect(screen.queryByRole('heading', { name: t.purge.title })).toBeNull();
  });
});

describe('the clean-up of a rehearsal (FC 098)', () => {
  it('shows how to clean a rehearsal in sandbox, linking to GitHub without running anything', async () => {
    show();
    await screen.findByRole('heading', { name: t.purge.title });
    const link = screen.getByRole('link', { name: t.purge.link });
    expect(link.getAttribute('href')).toContain(
      '/actions/workflows/sandbox-purge.yml'
    );
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.queryByRole('button', { name: t.purge.link })).toBeNull();
  });

  it('hides it in live', async () => {
    show({ history: { ...HISTORY, currentMode: 'live' } });
    await screen.findByText(t.history.empty);
    expect(screen.queryByRole('heading', { name: t.purge.title })).toBeNull();
  });
});

describe('the switch of FC 075', () => {
  it('explains the change is not immediate and asks for a reason', async () => {
    show();
    await screen.findByText(t.switch.notHot);
    fireEvent.click(screen.getByRole('button', { name: t.switch.prepare }));
    expect(await screen.findByText(t.switch.reason.required)).toBeTruthy();
    expect(api.prepareModeChange).not.toHaveBeenCalled();
  });

  it('asks for the other mode and shows the ticket to share when the account is not the owner', async () => {
    show({ isOwner: false });
    await screen.findByText(t.switch.ownerOnly);
    expect(
      screen.queryByRole('form', { name: t.switch.confirmTitle })
    ).toBeNull();
    api.prepareModeChange.mockResolvedValue(
      ok({
        challengeId: CHALLENGE,
        targetMode: 'live',
        expiresAt: '2026-12-10T18:10:00.000Z',
      })
    );
    type(t.switch.reason.label, ' Apertura ');
    fireEvent.click(screen.getByRole('button', { name: t.switch.prepare }));
    await screen.findByText(CHALLENGE);
    expect(api.prepareModeChange).toHaveBeenCalledWith('live', 'Apertura');
    expect(screen.getByText(t.switch.ticketShare)).toBeTruthy();
    expect(api.readModeHistory).toHaveBeenCalledTimes(2);
  });

  it('names a refusal of the request, and says the rest in general words', async () => {
    show({ history: { ...HISTORY, currentMode: 'live' } });
    await screen.findByText(t.switch.notHot);
    api.prepareModeChange.mockResolvedValue({
      ok: false,
      reason: 'SWITCH_TARGET_UNCHANGED',
    });
    type(t.switch.reason.label, 'Ensayo');
    fireEvent.click(screen.getByRole('button', { name: t.switch.prepare }));
    await screen.findByText(t.errors.SWITCH_TARGET_UNCHANGED);
    expect(api.prepareModeChange).toHaveBeenCalledWith('sandbox', 'Ensayo');
    api.prepareModeChange.mockResolvedValue({ ok: false, reason: 'offline' });
    fireEvent.click(screen.getByRole('button', { name: t.switch.prepare }));
    await screen.findByText(t.errors.unknown);
  });

  it('lets the owner confirm the ticket with the phrase and the code, and says the deadline', async () => {
    show();
    await screen.findByRole('form', { name: t.switch.confirmTitle });
    api.prepareModeChange.mockResolvedValue(
      ok({
        challengeId: CHALLENGE,
        targetMode: 'live',
        expiresAt: '2026-12-10T18:10:00.000Z',
      })
    );
    type(t.switch.reason.label, 'Apertura');
    fireEvent.click(screen.getByRole('button', { name: t.switch.prepare }));
    await screen.findByText(CHALLENGE);
    expect(screen.queryByText(t.switch.ticketShare)).toBeNull();
    expect(
      (screen.getByLabelText(t.switch.ticketField.label) as HTMLInputElement)
        .value
    ).toBe(CHALLENGE);
    expect(
      screen.getAllByText(/CONFIRMAR_CAMBIO_A_LIVE/).length
    ).toBeGreaterThan(0);
    api.confirmModeChange.mockResolvedValue(
      ok({
        code: 'SWITCH_PERMITTED',
        targetMode: 'live',
        approvalExpiresAt: '2026-12-11T18:00:00.000Z',
      })
    );
    type(t.switch.phrase.label, 'CONFIRMAR_CAMBIO_A_LIVE');
    type(t.switch.code.label, '123456');
    fireEvent.click(screen.getByRole('button', { name: t.switch.confirm }));
    await screen.findByText(t.switch.approved.split(' {mode}')[0], {
      exact: false,
    });
    expect(api.confirmModeChange).toHaveBeenCalledWith(
      CHALLENGE,
      'CONFIRMAR_CAMBIO_A_LIVE',
      '123456'
    );
    expect(screen.queryByText(CHALLENGE)).toBeNull();
    // A deadline to act on: it stays until it is closed.
    fireEvent.click(screen.getByRole('button', { name: t.switch.dismiss }));
    expect(screen.queryByText(/quedó aprobado/)).toBeNull();
  });

  it('checks the shape of the ticket and the code before asking, and names a refusal', async () => {
    show();
    await screen.findByRole('form', { name: t.switch.confirmTitle });
    type(t.switch.ticketField.label, 'nope');
    type(t.switch.code.label, '12');
    fireEvent.click(screen.getByRole('button', { name: t.switch.confirm }));
    expect(await screen.findByText(t.switch.ticketField.invalid)).toBeTruthy();
    expect(screen.getByText(t.switch.code.invalid)).toBeTruthy();
    expect(api.confirmModeChange).not.toHaveBeenCalled();
    api.confirmModeChange.mockResolvedValue({
      ok: false,
      reason: 'SWITCH_TOTP_FAILED',
    });
    type(t.switch.ticketField.label, CHALLENGE);
    type(t.switch.code.label, '000000');
    fireEvent.click(screen.getByRole('button', { name: t.switch.confirm }));
    await screen.findByText(t.errors.SWITCH_TOTP_FAILED);
    expect(api.readModeHistory).toHaveBeenCalledTimes(2);
  });
});

describe('the tabs (FC 099 F1)', () => {
  it('opens on «Pagos» and moves to «Mantenimiento», whose refusals it names', async () => {
    api.readMaintenance.mockResolvedValue(
      ok({
        active: false,
        reason: '',
        publicMessageEs: '',
        publicMessageEn: '',
        startedAt: null,
        endsAt: null,
        source: 'panel' as const,
        updatedBy: null,
        updatedAt: null,
      })
    );
    api.enableMaintenance.mockResolvedValue({
      ok: false,
      reason: 'MAINT_WINDOW_INVALID',
    });
    show();
    const payments = screen.getByRole('tab', { name: t.tabs.payments });
    expect(payments.getAttribute('aria-selected')).toBe('true');
    expect(api.readMaintenance).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.maintenance }));
    await screen.findByText(t.maintenance.off);
    type(t.maintenance.reason.label, 'Precios');
    type(t.maintenance.messageEs.label, 'Volvemos.');
    type(t.maintenance.messageEn.label, 'Back.');
    type(t.maintenance.code.label, '123456');
    fireEvent.submit(
      screen.getByRole('form', { name: t.maintenance.enableTitle })
    );
    await screen.findByText(t.errors.MAINT_WINDOW_INVALID);
    expect(screen.queryByRole('heading', { name: t.health.title })).toBeNull();
  });
});
