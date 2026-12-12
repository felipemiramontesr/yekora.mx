'use client';

/**
 * The operations console (FC 099, `{area}operacion/`, `users:manage`: the owner and the
 * administrators). Tab «Mantenimiento» (F1): the maintenance window of the store, in
 * AccountMaintenancePanel. Tab «Pagos» (F0): the payments mode and whether each processor answers, in words and
 * never as raw JSON; the approval still waiting for its redeploy; the history of the switch; the
 * screen of the FC 075 switch, whose rules it does not change; and, in sandbox only, how to clean a
 * rehearsal with the GitHub button of FC 098, which this page never runs.
 *
 * The API decides every rule (who asks, the owner alone confirms, the phrase, the code, three
 * attempts, ten minutes); this page shows what each call did and names each refusal.
 *
 * @module
 */
import {
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { PaymentModeHistory } from '@/lib/account/paymentsBunkerTypes';
import type { PaymentsHealth } from '@/lib/account/paymentsHealthTypes';
import {
  confirmModeChange,
  type OperationsFailure,
  prepareModeChange,
  readModeHistory,
  readPaymentsHealth,
} from '@/lib/api/operationsClient';
import { fill } from '@/lib/catalog/format';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import { AccountMaintenancePanel } from './AccountMaintenancePanel';
import { when } from './AccountOrders';
import { ConsoleTabs } from './consoleParts';

/** `account.operations` texts. */
type OperationsTexts = Messages['account']['operations'];

/** A payments mode. */
type Mode = PaymentsHealth['mode'];

/** The control of a text field, like the other consoles'. */
const CONTROL =
  'min-h-11 rounded-md border border-petroleo/30 bg-white px-3 aria-invalid:border-red-700';

/** The button of an action. */
const ACTION =
  'tap-target rounded-lg border border-petroleo/40 px-4 font-semibold disabled:opacity-60';

/** The workflow of FC 098 that cleans a rehearsal; the panel only links to it. */
const PURGE_WORKFLOW =
  'https://github.com/felipemiramontesr/yekora.mx/actions/workflows/sandbox-purge.yml';

/** The words the owner types to confirm each mode (FC 075 T1.1 P). */
const PHRASES: Record<Mode, string> = {
  live: 'CONFIRMAR_CAMBIO_A_LIVE',
  sandbox: 'CONFIRMAR_CAMBIO_A_SANDBOX',
};

/** The shape of a ticket and of a code of the authenticator. */
const TICKET = /^[0-9a-f]{64}$/;
const TOTP = /^\d{6}$/;

/** Where a read stands. */
type Phase<T> =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; data: T; at: Date };

/** The other mode: the only one the switch may ask for. */
const otherMode = (mode: Mode): Mode => (mode === 'live' ? 'sandbox' : 'live');

/** The message of a refusal: the console names each code; anything else is generic. */
function failureText(texts: OperationsTexts, reason: OperationsFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof OperationsTexts['errors']]
    : texts.errors.unknown;
}

/** Reads one source again and again, with its moment. */
function useRead<T>(
  read: () => Promise<{ ok: true; data: T } | { ok: false }>
) {
  const [phase, setPhase] = useState<Phase<T>>({ kind: 'loading' });
  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    const answer = await read();
    setPhase(
      answer.ok
        ? { kind: 'ready', data: answer.data, at: new Date() }
        : { kind: 'failed' }
    );
  }, [read]);
  useEffect(() => {
    void load();
  }, [load]);
  return [phase, load] as const;
}

/** The time of a moment, in the store's time zone. */
function timeOf(at: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  }).format(at);
}

/** Props of {@link AccountOperationsConsole}. */
interface AccountOperationsConsoleProps {
  /** `account.operations` texts. */
  texts: OperationsTexts;
  /** The word that introduces the example of a field. */
  exampleLabel: string;
  /** The language of the page, for the dates. */
  locale: Locale;
  /** Whether the account is the owner's: only the owner confirms a change of mode. */
  isOwner: boolean;
}

/** The tabs of the console. */
type Tab = 'payments' | 'maintenance';

/**
 * The operations console, with its tabs «Pagos» and «Mantenimiento».
 *
 * @param texts - `account.operations` texts.
 * @param exampleLabel - The word that introduces the example of a field.
 * @param locale - The language of the page.
 * @param isOwner - Whether the account is the owner's.
 */
export function AccountOperationsConsole({
  texts,
  exampleLabel,
  locale,
  isOwner,
}: Readonly<AccountOperationsConsoleProps>) {
  const base = useId();
  const [tab, setTab] = useState<Tab>('payments');
  const [health, checkHealth] = useRead(readPaymentsHealth);
  const [history, loadHistory] = useRead(readModeHistory);
  // The mode of the API: the history says it; the health too, when the history did not answer.
  let mode: Mode | null = null;
  if (history.kind === 'ready') mode = history.data.currentMode;
  else if (health.kind === 'ready') mode = health.data.mode;

  return (
    <section aria-labelledby={`${base}-title`} className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2 id={`${base}-title`} className="text-2xl font-semibold">
          {texts.title}
        </h2>
        <p className="text-petroleo/80">{texts.intro}</p>
      </header>
      <ConsoleTabs
        label={texts.tabs.label}
        prefix={`${base}-ops`}
        tabs={[
          ['payments', texts.tabs.payments],
          ['maintenance', texts.tabs.maintenance],
        ]}
        open={tab}
        onOpen={setTab}
      >
        {tab === 'payments' ? (
          <div className="flex flex-col gap-6 pt-4">
            <HealthPanel
              texts={texts}
              phase={health}
              locale={locale}
              onCheck={() => void checkHealth()}
            />
            <PendingNotice texts={texts} phase={history} locale={locale} />
            {mode !== null && (
              <SwitchPanel
                texts={texts}
                exampleLabel={exampleLabel}
                locale={locale}
                mode={mode}
                isOwner={isOwner}
                onChanged={() => void loadHistory()}
              />
            )}
            <HistoryTable texts={texts} phase={history} locale={locale} />
            {mode === 'sandbox' && <PurgeCard texts={texts.purge} />}
          </div>
        ) : (
          <div className="pt-4">
            <AccountMaintenancePanel
              texts={texts.maintenance}
              exampleLabel={exampleLabel}
              locale={locale}
              describe={(reason) => failureText(texts, reason)}
            />
          </div>
        )}
      </ConsoleTabs>
    </section>
  );
}

/** The mode and each processor, in words, with the moment of the reading. */
function HealthPanel({
  texts,
  phase,
  locale,
  onCheck,
}: Readonly<{
  texts: OperationsTexts;
  phase: Phase<PaymentsHealth>;
  locale: Locale;
  onCheck: () => void;
}>) {
  const t = texts.health;
  const base = useId();
  return (
    <section aria-labelledby={base} className="flex flex-col gap-3">
      <h3 id={base} className="text-lg font-semibold">
        {t.title}
      </h3>
      {phase.kind === 'loading' && <output>{t.loading}</output>}
      {phase.kind === 'failed' && (
        <p role="alert">
          {t.error}{' '}
          <button
            type="button"
            onClick={onCheck}
            className="underline underline-offset-4"
          >
            {t.retry}
          </button>
        </p>
      )}
      {phase.kind === 'ready' && (
        <>
          <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt>{t.mode}</dt>
            <dd>
              <span className="font-semibold">{t.modes[phase.data.mode]}</span>{' '}
              <span className="text-petroleo/80">
                {t.modeHint[phase.data.mode]}
              </span>
            </dd>
            {(['stripe', 'mercadoPago'] as const).map((processor) => (
              <div key={processor} className="contents">
                <dt>{t.processors[processor]}</dt>
                <dd>{t.states[phase.data.processors[processor]]}</dd>
              </div>
            ))}
          </dl>
          {phase.data.status === 'degraded' && <p role="alert">{t.degraded}</p>}
          <p className="text-sm text-petroleo/80">
            {fill(t.checkedAt, { time: timeOf(phase.at, locale) })}
          </p>
        </>
      )}
      <button
        type="button"
        disabled={phase.kind === 'loading'}
        onClick={onCheck}
        className={`${ACTION} self-start`}
      >
        {t.check}
      </button>
    </section>
  );
}

/** «Aprobado, falta redesplegar»: the approval the next start of the API will demand. */
function PendingNotice({
  texts,
  phase,
  locale,
}: Readonly<{
  texts: OperationsTexts;
  phase: Phase<PaymentModeHistory>;
  locale: Locale;
}>) {
  if (phase.kind !== 'ready' || phase.data.pendingDeployment === null) {
    return null;
  }
  const { targetMode, approvalExpiresAt } = phase.data.pendingDeployment;
  return (
    <section
      aria-label={texts.pending.title}
      className="flex flex-col gap-2 rounded-xl border-2 border-amber-700 bg-amber-50 p-4"
    >
      <h3 className="text-lg font-semibold">{texts.pending.title}</h3>
      <p>
        {fill(texts.pending.body, {
          mode: texts.health.modes[targetMode],
          deadline: when(approvalExpiresAt, locale),
        })}
      </p>
    </section>
  );
}

/** The latest ten tickets of the switch, by name. */
function HistoryTable({
  texts,
  phase,
  locale,
}: Readonly<{
  texts: OperationsTexts;
  phase: Phase<PaymentModeHistory>;
  locale: Locale;
}>) {
  const t = texts.history;
  const base = useId();
  return (
    <section aria-labelledby={base} className="flex flex-col gap-3">
      <h3 id={base} className="text-lg font-semibold">
        {t.title}
      </h3>
      {phase.kind === 'loading' && <output>{t.loading}</output>}
      {phase.kind === 'failed' && <p role="alert">{t.error}</p>}
      {phase.kind === 'ready' && phase.data.tickets.length === 0 && (
        <p>{t.empty}</p>
      )}
      {phase.kind === 'ready' && phase.data.tickets.length > 0 && (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <caption className="text-left text-petroleo/80">
              {t.caption}
            </caption>
            <thead>
              <tr>
                {(
                  [
                    'createdAt',
                    'targetMode',
                    'status',
                    'requestedBy',
                    'confirmedBy',
                    'reason',
                  ] as const
                ).map((column) => (
                  <th key={column} scope="col" className="px-2 py-1">
                    {t.columns[column]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {phase.data.tickets.map((ticket) => (
                <tr key={ticket.id} className="border-t border-petroleo/20">
                  <td className="px-2 py-1">
                    {when(ticket.createdAt, locale)}
                  </td>
                  <td className="px-2 py-1">
                    {texts.health.modes[ticket.targetMode]}
                  </td>
                  <td className="px-2 py-1">
                    {t.statuses[ticket.status]}
                    {ticket.status === 'CONSUMED' && (
                      <span className="block text-petroleo/80">
                        {ticket.activatedAt === null
                          ? t.notActivated
                          : fill(t.activated, {
                              date: when(ticket.activatedAt, locale),
                            })}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1">{ticket.requestedBy}</td>
                  <td className="px-2 py-1">{ticket.confirmedBy ?? t.none}</td>
                  <td className="px-2 py-1">{ticket.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** A ticket this page asked for: its code and when it runs out. */
interface Ticket {
  challengeId: string;
  expiresAt: string;
}

/**
 * The FC 075 switch: ask for the other mode with a reason, and, for the owner alone, confirm a
 * ticket with the canonical phrase and the code of the authenticator.
 */
function SwitchPanel({
  texts,
  exampleLabel,
  locale,
  mode,
  isOwner,
  onChanged,
}: Readonly<{
  texts: OperationsTexts;
  exampleLabel: string;
  locale: Locale;
  mode: Mode;
  isOwner: boolean;
  onChanged: () => void;
}>) {
  const t = texts.switch;
  const base = useId();
  const target = otherMode(mode);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [code, setCode] = useState('');
  const [phrase, setPhrase] = useState('');
  const [totp, setTotp] = useState('');
  const [errors, setErrors] = useState<{ code?: string; totp?: string }>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);
  const targetName = { mode: texts.health.modes[target] };

  /** Asks for the change: a ticket of ten minutes. */
  async function prepare() {
    const why = reason.trim();
    if (why === '') {
      setReasonError(t.reason.required);
      return;
    }
    setReasonError(undefined);
    setBusy(true);
    setNotice({ tone: 'pending', text: fill(t.preparingNotice, targetName) });
    const answer = await prepareModeChange(target, why);
    setBusy(false);
    if (!answer.ok) {
      setNotice({ tone: 'error', text: failureText(texts, answer.reason) });
      return;
    }
    // The ticket below says what was created, with its code to share.
    setNotice(null);
    setTicket(answer.data);
    setCode(answer.data.challengeId);
    setReason('');
    onChanged();
  }

  /** Confirms a ticket, after checking the shape of the code and of the six digits. */
  async function confirm() {
    const next = {
      code: TICKET.test(code.trim()) ? undefined : t.ticketField.invalid,
      totp: TOTP.test(totp.trim()) ? undefined : t.code.invalid,
    };
    setErrors(next);
    if (next.code || next.totp) return;
    setBusy(true);
    setNotice({ tone: 'pending', text: fill(t.confirmingNotice, targetName) });
    const answer = await confirmModeChange(
      code.trim(),
      phrase.trim(),
      totp.trim()
    );
    setBusy(false);
    setTotp('');
    if (!answer.ok) {
      setNotice({ tone: 'error', text: failureText(texts, answer.reason) });
      onChanged();
      return;
    }
    setTicket(null);
    setCode('');
    setPhrase('');
    // A deadline to act on: the notice stays until it is closed.
    setNotice({
      tone: 'success',
      text: fill(t.approved, {
        mode: texts.health.modes[answer.data.targetMode],
        deadline: when(answer.data.approvalExpiresAt, locale),
      }),
    });
    onChanged();
  }

  return (
    <section
      aria-labelledby={base}
      className="flex flex-col gap-3 rounded-xl border border-petroleo/30 p-4"
    >
      <h3 id={base} className="text-lg font-semibold">
        {t.title}
      </h3>
      <p>{t.notHot}</p>
      {notice && (
        <ActionNotice
          tone={notice.tone}
          message={notice.text}
          dismissLabel={t.dismiss}
          onDismiss={() => setNotice(null)}
          autoDismissMs={null}
        />
      )}
      <form
        noValidate
        aria-label={t.prepare}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          void prepare();
        }}
        className="flex max-w-xl flex-col gap-3"
      >
        <p className="font-semibold">
          {fill(t.target, { mode: texts.health.modes[target] })}
        </p>
        <Field
          id={`${base}-reason`}
          label={t.reason.label}
          description={t.reason.description}
          example={t.reason.example}
          exampleLabel={exampleLabel}
          error={reasonError}
        >
          {(control) => (
            <input
              {...control}
              className={CONTROL}
              value={reason}
              maxLength={255}
              autoComplete="off"
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        <button
          type="submit"
          disabled={busy}
          className={`${ACTION} self-start`}
        >
          {busy ? t.preparing : t.prepare}
        </button>
      </form>
      {ticket !== null && (
        <div className="flex max-w-xl flex-col gap-1">
          <output className="block">
            {fill(t.ticket, {
              time: timeOf(new Date(ticket.expiresAt), locale),
            })}
          </output>
          <code className="break-all rounded-md bg-white/60 px-2 py-1 font-mono text-sm">
            {ticket.challengeId}
          </code>
          {!isOwner && <p>{t.ticketShare}</p>}
        </div>
      )}
      {isOwner ? (
        <form
          noValidate
          aria-label={t.confirmTitle}
          onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
            event.preventDefault();
            void confirm();
          }}
          className="flex max-w-xl flex-col gap-3"
        >
          <h4 className="font-semibold">{t.confirmTitle}</h4>
          <Field
            id={`${base}-ticket`}
            label={t.ticketField.label}
            description={t.ticketField.description}
            example={t.ticketField.example}
            exampleLabel={exampleLabel}
            error={errors.code}
          >
            {(control) => (
              <input
                {...control}
                className={`${CONTROL} font-mono`}
                value={code}
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setCode(event.target.value)}
              />
            )}
          </Field>
          <Field
            id={`${base}-phrase`}
            label={t.phrase.label}
            description={fill(t.phrase.description, {
              phrase: PHRASES[target],
            })}
            example={PHRASES[target]}
            exampleLabel={exampleLabel}
          >
            {(control) => (
              <input
                {...control}
                className={`${CONTROL} font-mono`}
                value={phrase}
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setPhrase(event.target.value)}
              />
            )}
          </Field>
          <Field
            id={`${base}-totp`}
            label={t.code.label}
            description={t.code.description}
            example={t.code.example}
            exampleLabel={exampleLabel}
            error={errors.totp}
          >
            {(control) => (
              <input
                {...control}
                className={CONTROL}
                value={totp}
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                onChange={(event) => setTotp(event.target.value)}
              />
            )}
          </Field>
          <button
            type="submit"
            disabled={busy}
            className={`${ACTION} self-start`}
          >
            {busy ? t.confirming : t.confirm}
          </button>
        </form>
      ) : (
        <p>{t.ownerOnly}</p>
      )}
    </section>
  );
}

/** In sandbox only: how to clean a rehearsal with the GitHub button, which the panel never runs. */
function PurgeCard({ texts }: Readonly<{ texts: OperationsTexts['purge'] }>) {
  const base = useId();
  return (
    <section
      aria-labelledby={base}
      className="flex flex-col gap-3 rounded-xl border border-petroleo/20 bg-white/60 p-4"
    >
      <h3 id={base} className="text-lg font-semibold">
        {texts.title}
      </h3>
      <p>{texts.intro}</p>
      <ol className="list-decimal pl-6">
        <li>{texts.step1}</li>
        <li>{texts.step2}</li>
        <li>{texts.step3}</li>
        <li>{texts.step4}</li>
      </ol>
      <a
        href={PURGE_WORKFLOW}
        target="_blank"
        rel="noopener noreferrer"
        className="tap-target self-start font-semibold underline underline-offset-4"
      >
        {texts.link}
      </a>
    </section>
  );
}
