'use client';

/**
 * The tab «Mantenimiento» of the operations console (FC 099 F1, `users:manage`): the state of the
 * window with its countdown, the form that opens one (reason, the public message in both
 * languages, 5 to 240 minutes and the code of the authenticator) and the button that closes it.
 *
 * The API decides every rule (T1.1: the code first, then the window); this page checks the shape
 * of what was typed, sends each change once with its Idempotency-Key and names each refusal.
 *
 * @module
 */
import { Power, RotateCw } from 'lucide-react';
import {
  type ReactNode,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  MAINTENANCE_MINUTES,
  type MaintenanceState,
} from '@/lib/account/maintenanceTypes';
import {
  disableMaintenance,
  enableMaintenance,
  type OperationsFailure,
  readMaintenance,
} from '@/lib/api/operationsClient';
import { fill } from '@/lib/catalog/format';
import { ActionNotice } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import { useKeyedWrite } from './consoleParts';
import { Button } from '../ui/Button';

/** `account.operations.maintenance` texts. */
type MaintenanceTexts = Messages['account']['operations']['maintenance'];

/** The control of a text field, like the other consoles'. */
const CONTROL =
  'min-h-11 rounded-md border border-petroleo/30 bg-white px-3 aria-invalid:border-red-700';
const TOTP = /^\d{6}$/;
const MINUTES = /^\d{1,3}$/;
/** How often the countdown moves. */
const TICK_MS = 30_000;

/** Where the read of the window stands. */
type Phase =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; data: MaintenanceState };

/** The hour of a moment, in the store's time zone. */
function hourOf(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  }).format(new Date(iso));
}

/** Whether the window still counts at this moment of the page. */
const counts = (state: MaintenanceState, now: number) =>
  state.active && state.endsAt !== null && Date.parse(state.endsAt) > now;

/** Props of {@link AccountMaintenancePanel}. */
interface AccountMaintenancePanelProps {
  /** `account.operations.maintenance` texts. */
  texts: MaintenanceTexts;
  /** The word that introduces the example of a field. */
  exampleLabel: string;
  /** The language of the page, for the hours. */
  locale: Locale;
  /** The words of a refusal, as the console names them. */
  describe: (reason: OperationsFailure) => string;
}

/**
 * The tab «Mantenimiento».
 *
 * @param texts - `account.operations.maintenance` texts.
 * @param exampleLabel - The word that introduces the example of a field.
 * @param locale - The language of the page.
 * @param describe - The words of a refusal.
 */
export function AccountMaintenancePanel({
  texts,
  exampleLabel,
  locale,
  describe,
}: Readonly<AccountMaintenancePanelProps>) {
  const base = useId();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [now, setNow] = useState(() => Date.now());
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    const answer = await readMaintenance();
    setPhase(
      answer.ok ? { kind: 'ready', data: answer.data } : { kind: 'failed' }
    );
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  /** A change the API accepted: the new state and what to say. */
  const changed = (data: MaintenanceState, text: string) => {
    setNow(Date.now());
    setPhase({ kind: 'ready', data });
    setDone(text);
  };

  return (
    <section aria-labelledby={`${base}-title`} className="flex flex-col gap-4">
      <h3 id={`${base}-title`} className="text-lg font-semibold">
        {texts.title}
      </h3>
      <p className="max-w-2xl text-petroleo/80">{texts.intro}</p>
      {done !== null && (
        <ActionNotice
          tone="success"
          message={done}
          dismissLabel={texts.dismiss}
          onDismiss={() => setDone(null)}
        />
      )}
      {phase.kind === 'loading' && <output>{texts.loading}</output>}
      {phase.kind === 'failed' && (
        <p role="alert">
          {texts.error}{' '}
          <Button
            icon={RotateCw}
            type="button"
            onClick={() => void load()}
            variant="link"
          >
            {texts.retry}
          </Button>
        </p>
      )}
      {phase.kind === 'ready' && (
        <>
          <StateCard
            texts={texts}
            state={phase.data}
            now={now}
            locale={locale}
          />
          {counts(phase.data, now) ? (
            <DisableForm
              texts={texts}
              exampleLabel={exampleLabel}
              describe={describe}
              onDone={(data) => changed(data, texts.disabled)}
            />
          ) : (
            <EnableForm
              texts={texts}
              exampleLabel={exampleLabel}
              describe={describe}
              onDone={(data) =>
                changed(
                  data,
                  fill(texts.enabled, {
                    // An open window always carries its end.
                    time: hourOf(data.endsAt as string, locale),
                  })
                )
              }
            />
          )}
        </>
      )}
    </section>
  );
}

/** Whether the store is in maintenance, until when, who opened it, why and what buyers read. */
function StateCard({
  texts,
  state,
  now,
  locale,
}: Readonly<{
  texts: MaintenanceTexts;
  state: MaintenanceState;
  now: number;
  locale: Locale;
}>) {
  const on = counts(state, now);
  const endsAt = state.endsAt ?? '';
  const minutes = Math.max(1, Math.ceil((Date.parse(endsAt) - now) / 60_000));
  return (
    <section
      aria-label={texts.stateTitle}
      className={`flex flex-col gap-1 rounded-xl border-2 p-4 ${on ? 'border-amber-700 bg-amber-50' : 'border-petroleo/20'}`}
    >
      <h4 className="font-semibold">{texts.stateTitle}</h4>
      {on ? (
        <>
          <p className="font-semibold">
            {fill(texts.on, { time: hourOf(endsAt, locale) })}{' '}
            {fill(texts.remaining, { minutes: String(minutes) })}
          </p>
          <p>
            {fill(texts.sources[state.source], {
              name: state.updatedBy ?? texts.someone,
            })}
          </p>
          <p>{fill(texts.reasonShown, { reason: state.reason })}</p>
          <p>
            {fill(texts.messagesShown, {
              es: state.publicMessageEs,
              en: state.publicMessageEn,
            })}
          </p>
        </>
      ) : (
        <p>{texts.off}</p>
      )}
    </section>
  );
}

/**
 * A form of the tab: its title, what it does while it is sent, its error and its button
 * (FC 100 F1).
 */
function ToggleForm({
  title,
  sender,
  dismissLabel,
  action,
  pending,
  working,
  onSubmit,
  children,
}: Readonly<{
  title: string;
  sender: Pick<
    ReturnType<typeof useKeyedWrite<OperationsFailure>>,
    'busy' | 'error' | 'dismiss'
  >;
  dismissLabel: string;
  action: string;
  pending: string;
  working: string;
  onSubmit: () => void;
  children: ReactNode;
}>) {
  const { busy, error } = sender;
  return (
    <form
      noValidate
      aria-label={title}
      onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit();
      }}
      className="flex max-w-xl flex-col gap-3 rounded-xl border border-petroleo/30 p-4"
    >
      <h4 className="font-semibold">{title}</h4>
      {busy && (
        <ActionNotice
          tone="pending"
          message={working}
          dismissLabel={dismissLabel}
          onDismiss={sender.dismiss}
        />
      )}
      {error !== null && (
        <ActionNotice
          tone="error"
          message={error}
          dismissLabel={dismissLabel}
          onDismiss={sender.dismiss}
        />
      )}
      {children}
      <Button
        icon={Power}
        type="submit"
        disabled={busy}
        variant="secondary"
        className="self-start"
      >
        {busy ? pending : action}
      </Button>
    </form>
  );
}

/** The code of the authenticator, as both forms ask for it. */
function CodeField({
  id,
  texts,
  exampleLabel,
  value,
  error,
  onChange,
}: Readonly<{
  id: string;
  texts: MaintenanceTexts;
  exampleLabel: string;
  value: string;
  error: string | undefined;
  onChange: (next: string) => void;
}>) {
  return (
    <Field
      id={id}
      label={texts.code.label}
      description={texts.code.description}
      example={texts.code.example}
      exampleLabel={exampleLabel}
      error={error}
    >
      {(control) => (
        <input
          {...control}
          className={CONTROL}
          value={value}
          inputMode="numeric"
          maxLength={6}
          autoComplete="one-time-code"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

/** The fields of a new window. */
type Draft = Record<'reason' | 'messageEs' | 'messageEn', string>;

/** The form that opens a window. */
function EnableForm({
  texts,
  exampleLabel,
  describe,
  onDone,
}: Readonly<{
  texts: MaintenanceTexts;
  exampleLabel: string;
  describe: (reason: OperationsFailure) => string;
  onDone: (data: MaintenanceState) => void;
}>) {
  const base = useId();
  const [draft, setDraft] = useState<Draft>({
    reason: '',
    messageEs: '',
    messageEn: '',
  });
  const [minutes, setMinutes] = useState('30');
  const [totp, setTotp] = useState('');
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const sender = useKeyedWrite(describe);

  const edit = (apply: () => void) => {
    sender.edited();
    apply();
  };

  async function submit() {
    const duration = Number(minutes.trim());
    const next: Partial<Record<string, string>> = {
      reason: draft.reason.trim() ? undefined : texts.reason.required,
      messageEs: draft.messageEs.trim() ? undefined : texts.messageEs.required,
      messageEn: draft.messageEn.trim() ? undefined : texts.messageEn.required,
      minutes:
        MINUTES.test(minutes.trim()) &&
        duration >= MAINTENANCE_MINUTES.min &&
        duration <= MAINTENANCE_MINUTES.max
          ? undefined
          : texts.duration.invalid,
      totp: TOTP.test(totp.trim()) ? undefined : texts.code.invalid,
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    const data = await sender.send((key) =>
      enableMaintenance(
        {
          reason: draft.reason.trim(),
          publicMessageEs: draft.messageEs.trim(),
          publicMessageEn: draft.messageEn.trim(),
          durationMinutes: duration,
          totpCode: totp.trim(),
        },
        key
      )
    );
    setTotp('');
    if (data !== null) onDone(data);
  }

  const text = (name: keyof Draft, maxLength: number) => (
    <Field
      id={`${base}-${name}`}
      label={texts[name].label}
      description={texts[name].description}
      example={texts[name].example}
      exampleLabel={exampleLabel}
      error={errors[name]}
    >
      {(control) => (
        <input
          {...control}
          className={CONTROL}
          value={draft[name]}
          maxLength={maxLength}
          autoComplete="off"
          onChange={(event) =>
            edit(() => setDraft({ ...draft, [name]: event.target.value }))
          }
        />
      )}
    </Field>
  );

  return (
    <ToggleForm
      title={texts.enableTitle}
      sender={sender}
      dismissLabel={texts.dismiss}
      action={texts.enable}
      pending={texts.enabling}
      working={fill(texts.enablingNotice, { minutes: minutes.trim() })}
      onSubmit={() => void submit()}
    >
      {text('reason', 300)}
      {text('messageEs', 300)}
      {text('messageEn', 300)}
      <Field
        id={`${base}-minutes`}
        label={texts.duration.label}
        description={texts.duration.description}
        example={texts.duration.example}
        exampleLabel={exampleLabel}
        error={errors.minutes}
      >
        {(control) => (
          <input
            {...control}
            className={CONTROL}
            value={minutes}
            inputMode="numeric"
            maxLength={3}
            autoComplete="off"
            onChange={(event) => edit(() => setMinutes(event.target.value))}
          />
        )}
      </Field>
      <CodeField
        id={`${base}-totp`}
        texts={texts}
        exampleLabel={exampleLabel}
        value={totp}
        error={errors.totp}
        onChange={(next) => edit(() => setTotp(next))}
      />
    </ToggleForm>
  );
}

/** The form that closes the window. */
function DisableForm({
  texts,
  exampleLabel,
  describe,
  onDone,
}: Readonly<{
  texts: MaintenanceTexts;
  exampleLabel: string;
  describe: (reason: OperationsFailure) => string;
  onDone: (data: MaintenanceState) => void;
}>) {
  const base = useId();
  const [totp, setTotp] = useState('');
  const [error, setError] = useState<string | undefined>();
  const sender = useKeyedWrite(describe);

  async function submit() {
    if (!TOTP.test(totp.trim())) {
      setError(texts.code.invalid);
      return;
    }
    setError(undefined);
    const data = await sender.send((key) =>
      disableMaintenance(totp.trim(), key)
    );
    setTotp('');
    if (data !== null) onDone(data);
  }

  return (
    <ToggleForm
      title={texts.disableTitle}
      sender={sender}
      dismissLabel={texts.dismiss}
      action={texts.disable}
      pending={texts.disabling}
      working={texts.disablingNotice}
      onSubmit={() => void submit()}
    >
      <p>{texts.disableHint}</p>
      <CodeField
        id={`${base}-totp`}
        texts={texts}
        exampleLabel={exampleLabel}
        value={totp}
        error={error}
        onChange={(next) => {
          sender.edited();
          setTotp(next);
        }}
      />
    </ToggleForm>
  );
}
