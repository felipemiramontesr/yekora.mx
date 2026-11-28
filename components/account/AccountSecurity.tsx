'use client';

import qrcode from 'qrcode-generator';
import {
  type ReactNode,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { PASSWORD_RULES } from '@/lib/account/passwordPolicy';
import type { MeResponse } from '@/lib/account/authTypes';
import {
  changePassword,
  closeOtherSessions,
  closeSession,
  disableTotp,
  enableTotp,
  forgetAllDevices,
  forgetDevice,
  listDevices,
  listSessions,
  readTwoFactor,
  regenerateBackupCodes,
  type SecurityFailure,
  setupTotp,
} from '@/lib/api/accountSecurityClient';
import { fill } from '@/lib/catalog/format';
import { TextField } from '../ui/TextField';
import {
  NewPasswordFields,
  newPasswordReady,
  PasswordField,
} from './PasswordFields';

/** `account.security` texts. */
type Texts = Messages['account']['security'];

/** A session as the list answers it. */
type Session = Extract<
  Awaited<ReturnType<typeof listSessions>>,
  { ok: true }
>['data']['items'][number];

/** A remembered device as the list answers it. */
type Device = Extract<
  Awaited<ReturnType<typeof listDevices>>,
  { ok: true }
>['data']['items'][number];

/** Whether the second factor is on, and whether it must stay on. */
interface SecondFactor {
  enabled: boolean;
  mandatory: boolean;
}

/** What every card needs: its texts, and where to say what happened. */
interface CardContext {
  messages: Messages['account'];
  texts: Texts;
  locale: Locale;
  say: (text: string) => void;
  fail: (reason: SecurityFailure) => void;
}

const BUTTON =
  'tap-target self-start rounded-lg bg-petroleo px-5 font-semibold text-marfil disabled:cursor-not-allowed disabled:opacity-60';
const LINK = 'tap-target self-start underline underline-offset-4';

/** The browsers and systems a `User-Agent` is named by; the first match wins. */
const BROWSERS = [
  ['Edg/', 'Edge'],
  ['OPR/', 'Opera'],
  ['Firefox/', 'Firefox'],
  ['Chrome/', 'Chrome'],
  ['Safari/', 'Safari'],
] as const;
const SYSTEMS = [
  ['Android', 'Android'],
  ['iPhone', 'iPhone'],
  ['iPad', 'iPad'],
  ['Windows', 'Windows'],
  ['Mac OS', 'macOS'],
  ['Linux', 'Linux'],
] as const;

/** «Firefox · Windows» out of a `User-Agent`, or the words for one that says neither. */
function deviceName(userAgent: string | null, unknown: string): string {
  const named = (table: readonly (readonly [string, string])[]) =>
    table.find(([mark]) => userAgent?.includes(mark))?.[1];
  const parts = [named(BROWSERS), named(SYSTEMS)].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : unknown;
}

/** A moment of the API in the page's language, Mexico City time. */
function moment(value: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  }).format(new Date(value));
}

/** One card of the section, named by its heading. */
function Card({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-petroleo/20 p-4"
    >
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * A native modal `<dialog>` (WCAG 2.1 AA, FC 079 T0.5): the browser traps the focus inside and
 * returns it on closing, and Escape closes it, except where closing would lose what is shown once.
 */
function Modal({
  title,
  onClose,
  keep,
  children,
}: Readonly<{
  title: string;
  onClose: () => void;
  /** True while Escape must not close it (the backup codes). */
  keep?: boolean;
  children: ReactNode;
}>) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  // A layout effect: its cleanup runs while the dialog is still in the page.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // Closing, rather than only removing it, gives the focus back to what opened it.
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!keep) onClose();
      }}
      className="m-auto max-h-[calc(100%-2rem)] w-[min(28rem,calc(100%-2rem))] flex-col gap-4 overflow-y-auto rounded-lg border border-petroleo/30 bg-white p-5 text-petroleo open:flex backdrop:bg-petroleo/60"
    >
      <h3 id={id} className="text-lg font-semibold">
        {title}
      </h3>
      {children}
    </dialog>
  );
}

/** A refusal inside a form or a dialog, announced at once. */
function Alert({ text }: Readonly<{ text: string | null }>) {
  return text ? (
    <p role="alert" className="font-medium text-red-800">
      {text}
    </p>
  ) : null;
}

/** Card 1: the change of password, with the live list of the rules (FC 042). */
function PasswordCard({
  context,
  user,
  onChanged,
}: Readonly<{
  context: CardContext;
  user: MeResponse;
  onChanged: () => void;
}>) {
  const { messages, texts, say } = context;
  const base = useId();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const personal = { email: user.email, fullName: user.fullName };
  const ready =
    current !== '' &&
    newPasswordReady(password, confirm, personal, PASSWORD_RULES);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    say('');
    const result = await changePassword({
      currentPassword: current,
      newPassword: password,
      confirmPassword: confirm,
    });
    setBusy(false);
    if (!result.ok) {
      setError(texts.errors[result.reason]);
      return;
    }
    setCurrent('');
    setPassword('');
    setConfirm('');
    say(texts.password.done);
    onChanged();
  }

  return (
    <Card title={texts.password.title}>
      <p className="text-petroleo/80">{texts.password.intro}</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Alert text={error} />
        <PasswordField
          id={`${base}-current`}
          label={texts.password.current}
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
          toggle={{
            show: texts.password.showCurrent,
            hide: texts.password.hideCurrent,
          }}
          hint={messages.password.fields.current}
          exampleLabel={messages.exampleLabel}
        />
        <NewPasswordFields
          id={`${base}-new`}
          labels={{
            password: texts.password.new,
            confirm: texts.password.repeat,
          }}
          password={password}
          confirm={confirm}
          onPassword={setPassword}
          onConfirm={setConfirm}
          context={personal}
          rules={PASSWORD_RULES}
          texts={messages.password}
          exampleLabel={messages.exampleLabel}
        />
        <button type="submit" disabled={!ready || busy} className={BUTTON}>
          {busy ? texts.working : texts.password.submit}
        </button>
      </form>
    </Card>
  );
}

/** Where and since when one session or device was opened. */
function Origin({
  context,
  userAgent,
  ip,
  createdAt,
}: Readonly<{
  context: CardContext;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
}>) {
  const { texts, locale } = context;
  return (
    <>
      <p className="font-semibold">
        {deviceName(userAgent, texts.unknownDevice)}
      </p>
      <p className="text-sm text-petroleo/80">
        {fill(texts.since, { date: moment(createdAt, locale) })}
        {ip ? ` · IP ${ip}` : ''}
      </p>
    </>
  );
}

/** A one-click action of a list: says what happened, then reads the list again. */
function useAction({ say, fail }: CardContext, reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  async function run(
    action: () => ReturnType<typeof closeSession>,
    done: string
  ) {
    setBusy(true);
    say('');
    const result = await action();
    if (result.ok) say(done);
    else fail(result.reason);
    await reload();
    setBusy(false);
  }
  return { busy, run };
}

/** Card 2: the open sessions, the one in use marked, and closing the others. */
function SessionsCard({
  context,
  sessions,
  reload,
}: Readonly<{
  context: CardContext;
  sessions: Session[] | null;
  reload: () => Promise<void>;
}>) {
  const { texts } = context;
  const { busy, run } = useAction(context, reload);

  return (
    <Card title={texts.sessions.title}>
      <p className="text-petroleo/80">{texts.sessions.intro}</p>
      {sessions === null ? (
        <output className="block">{texts.loading}</output>
      ) : (
        <ul className="flex flex-col gap-3">
          {sessions.map((session) => (
            <li
              key={session.id}
              className="flex flex-col gap-1 border-t border-petroleo/10 pt-3"
            >
              <Origin context={context} {...session} />
              {session.isCurrent ? (
                <p className="text-sm font-medium text-green-900">
                  {texts.sessions.current}
                </p>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => closeSession(session.id),
                      texts.sessions.closed
                    )
                  }
                  aria-label={`${texts.sessions.close}: ${deviceName(session.userAgent, texts.unknownDevice)}, ${moment(session.createdAt, context.locale)}`}
                  className={LINK}
                >
                  {texts.sessions.close}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {sessions?.some((session) => !session.isCurrent) && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(closeOtherSessions, texts.sessions.closedOthers)
          }
          className={BUTTON}
        >
          {texts.sessions.closeOthers}
        </button>
      )}
    </Card>
  );
}

/** Card 3: the devices that skip the code, and forgetting them. */
function DevicesCard({
  context,
  devices,
  reload,
}: Readonly<{
  context: CardContext;
  devices: Device[] | null;
  reload: () => Promise<void>;
}>) {
  const { texts, locale } = context;
  const { busy, run } = useAction(context, reload);

  return (
    <Card title={texts.devices.title}>
      <p className="text-petroleo/80">{texts.devices.intro}</p>
      {devices === null && <output className="block">{texts.loading}</output>}
      {devices?.length === 0 && <p>{texts.devices.empty}</p>}
      <ul className="flex flex-col gap-3">
        {devices?.map((device) => (
          <li
            key={device.id}
            className="flex flex-col gap-1 border-t border-petroleo/10 pt-3"
          >
            <Origin context={context} {...device} />
            <p className="text-sm text-petroleo/80">
              {fill(texts.devices.until, {
                date: moment(device.expiresAt, locale),
              })}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() => forgetDevice(device.id), texts.devices.forgotten)
              }
              aria-label={`${texts.devices.forget}: ${deviceName(device.userAgent, texts.unknownDevice)}, ${moment(device.createdAt, locale)}`}
              className={LINK}
            >
              {texts.devices.forget}
            </button>
          </li>
        ))}
      </ul>
      {devices !== null && devices.length > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(forgetAllDevices, texts.devices.forgottenAll)}
          className={BUTTON}
        >
          {texts.devices.forgetAll}
        </button>
      )}
    </Card>
  );
}

/** The QR code of an `otpauth://` URI, as an image the CSP allows (`img-src data:`). */
function qrImage(uri: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(uri);
  qr.make();
  return qr.createDataURL(5, 16);
}

/** The eight backup codes, shown this once; the dialog closes only with its button. */
function Codes({
  context,
  codes,
  onClose,
}: Readonly<{
  context: CardContext;
  codes: readonly string[];
  onClose: () => void;
}>) {
  const { backup } = context.messages;
  return (
    <Modal title={backup.title} onClose={onClose} keep>
      <p>{backup.intro}</p>
      <ul aria-label={backup.listLabel} className="grid grid-cols-2 gap-2">
        {codes.map((code) => (
          <li key={code} className="rounded-md bg-arena/40 px-3 py-2 font-mono">
            {code}
          </li>
        ))}
      </ul>
      <button type="button" onClick={onClose} className={BUTTON}>
        {backup.continue}
      </button>
    </Modal>
  );
}

/** Linking an authenticator: the QR code, the key as text and the first code. */
function EnableDialog({
  context,
  secret,
  onCodes,
  onClose,
}: Readonly<{
  context: CardContext;
  secret: { secret: string; otpauthUri: string };
  onCodes: (codes: string[]) => void;
  onClose: () => void;
}>) {
  const { messages, texts } = context;
  const base = useId();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await enableTotp(code);
    setBusy(false);
    if (result.ok) onCodes(result.data.backupCodes);
    else setError(texts.errors[result.reason]);
  }

  return (
    <Modal title={texts.twoFactor.enableTitle} onClose={onClose}>
      <p>{messages.enroll.scan}</p>
      <img
        src={qrImage(secret.otpauthUri)}
        alt={messages.enroll.qrAlt}
        width={200}
        height={200}
        className="self-center rounded-md border border-petroleo/20 bg-white p-2"
      />
      <p className="text-sm">{messages.enroll.manual}</p>
      <code className="rounded-md bg-arena/40 px-3 py-2 font-mono break-all">
        {secret.secret}
      </code>
      <a href={secret.otpauthUri} className={LINK}>
        {messages.enroll.openApp}
      </a>
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <Alert text={error} />
        <TextField
          id={`${base}-code`}
          label={messages.enroll.label}
          {...texts.fields.code}
          exampleLabel={messages.exampleLabel}
          input={{
            value: code,
            onChange: (event) => setCode(event.target.value.trim()),
            inputMode: 'numeric',
            autoComplete: 'one-time-code',
            maxLength: 6,
          }}
        />
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={busy || !/^\d{6}$/.test(code)}
            className={BUTTON}
          >
            {busy ? texts.working : messages.enroll.submit}
          </button>
          <button type="button" onClick={onClose} className={LINK}>
            {texts.cancel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Turning it off, or asking for new codes: the password, and for the first also a code. */
function ConfirmDialog({
  context,
  kind,
  onDisabled,
  onCodes,
  onClose,
}: Readonly<{
  context: CardContext;
  kind: 'disable' | 'codes';
  onDisabled: () => void;
  onCodes: (codes: string[]) => void;
  onClose: () => void;
}>) {
  const { messages, texts } = context;
  const base = useId();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const off = kind === 'disable';
  const words = off ? texts.twoFactor.disable : texts.twoFactor.codes;
  const ready = password !== '' && (!off || /^(?:\d{6}|\d{8})$/.test(code));
  const refused = (reason: SecurityFailure) => {
    setError(texts.errors[reason]);
    setBusy(false);
  };

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    if (off) {
      const result = await disableTotp({ password, code });
      if (result.ok) onDisabled();
      else refused(result.reason);
      return;
    }
    const result = await regenerateBackupCodes(password);
    if (result.ok) onCodes(result.data.backupCodes);
    else refused(result.reason);
  }

  return (
    <Modal title={words.title} onClose={onClose}>
      <p>{words.text}</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <Alert text={error} />
        <PasswordField
          id={`${base}-password`}
          label={texts.password.current}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          toggle={{
            show: texts.password.showCurrent,
            hide: texts.password.hideCurrent,
          }}
          hint={messages.password.fields.current}
          exampleLabel={messages.exampleLabel}
        />
        {off && (
          <TextField
            id={`${base}-code`}
            label={texts.twoFactor.disable.code}
            {...texts.fields.secondFactor}
            exampleLabel={messages.exampleLabel}
            input={{
              value: code,
              onChange: (event) => setCode(event.target.value.trim()),
              inputMode: 'numeric',
              autoComplete: 'one-time-code',
              maxLength: 8,
            }}
          />
        )}
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={busy || !ready} className={BUTTON}>
            {busy ? texts.working : words.submit}
          </button>
          <button type="button" onClick={onClose} className={LINK}>
            {texts.cancel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** What the card of the second factor has open. */
type OpenDialog =
  | { kind: 'enable'; secret: { secret: string; otpauthUri: string } }
  | { kind: 'disable' | 'codes' }
  | { kind: 'shown'; codes: string[] }
  | null;

/** Card 4: the second factor, its linking, its backup codes and turning it off. */
function TwoFactorCard({
  context,
  state,
  reload,
}: Readonly<{
  context: CardContext;
  state: SecondFactor | null;
  reload: () => Promise<void>;
}>) {
  const { texts, say, fail } = context;
  const words = texts.twoFactor;
  const [open, setOpen] = useState<OpenDialog>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setOpen(null);
  const shown = (codes: string[]) => {
    setOpen({ kind: 'shown', codes });
    void reload();
  };

  async function start() {
    if (busy) return;
    setBusy(true);
    say('');
    const result = await setupTotp();
    setBusy(false);
    if (result.ok) setOpen({ kind: 'enable', secret: result.data });
    else fail(result.reason);
  }

  return (
    <Card title={words.title}>
      {state === null ? (
        <output className="block">{texts.loading}</output>
      ) : (
        <>
          <p className="font-medium">{state.enabled ? words.on : words.off}</p>
          {state.enabled ? (
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setOpen({ kind: 'codes' })}
                className={BUTTON}
              >
                {words.codes.open}
              </button>
              {!state.mandatory && (
                <button
                  type="button"
                  onClick={() => setOpen({ kind: 'disable' })}
                  className={LINK}
                >
                  {words.disable.open}
                </button>
              )}
            </div>
          ) : (
            // Never `disabled`: a disabled button loses the focus the dialog gives back.
            <button
              type="button"
              aria-disabled={busy}
              onClick={() => void start()}
              className={`${BUTTON} aria-disabled:opacity-60`}
            >
              {words.enable}
            </button>
          )}
          {state.mandatory && <p className="text-sm">{words.mandatory}</p>}
        </>
      )}
      <p className="text-sm text-petroleo/80">{words.remembered}</p>
      <p className="text-sm text-petroleo/80">{words.lost}</p>
      {open?.kind === 'enable' && (
        <EnableDialog
          context={context}
          secret={open.secret}
          onCodes={shown}
          onClose={close}
        />
      )}
      {(open?.kind === 'disable' || open?.kind === 'codes') && (
        <ConfirmDialog
          context={context}
          kind={open.kind}
          onDisabled={() => {
            close();
            say(words.disable.done);
            void reload();
          }}
          onCodes={shown}
          onClose={close}
        />
      )}
      {open?.kind === 'shown' && (
        <Codes context={context} codes={open.codes} onClose={close} />
      )}
    </Card>
  );
}

/**
 * «Seguridad» of the account area (FC 079 F3, T0.5): four cards, for the password, the open
 * sessions, the remembered devices and the second factor. The API decides every rule; the secret
 * of an authenticator and the backup codes live only in this page while their dialog is open.
 *
 * @param messages - `account` texts.
 * @param locale - Language of the page.
 * @param user - The signed-in account, so a new password cannot hold its e-mail or name.
 */
export function AccountSecurity({
  messages,
  locale,
  user,
}: Readonly<{
  messages: Messages['account'];
  locale: Locale;
  user: MeResponse;
}>) {
  const texts = messages.security;
  const [note, setNote] = useState<{ error: boolean; text: string }>({
    error: false,
    text: '',
  });
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [factor, setFactor] = useState<SecondFactor | null>(null);

  const say = useCallback(
    (text: string) => setNote({ error: false, text }),
    []
  );
  const fail = useCallback(
    (reason: SecurityFailure) =>
      setNote({ error: true, text: texts.errors[reason] }),
    [texts]
  );

  const loadSessions = useCallback(async () => {
    const result = await listSessions();
    if (result.ok) setSessions(result.data.items);
    else fail(result.reason);
  }, [fail]);
  const loadDevices = useCallback(async () => {
    const result = await listDevices();
    if (result.ok) setDevices(result.data.items);
    else fail(result.reason);
  }, [fail]);
  // Turning the second factor on or off also forgets the remembered devices.
  const loadFactor = useCallback(async () => {
    const result = await readTwoFactor();
    if (result.ok) setFactor(result.data);
    else fail(result.reason);
    await loadDevices();
  }, [fail, loadDevices]);

  useEffect(() => {
    void loadSessions();
    void loadFactor();
  }, [loadSessions, loadFactor]);

  const context = { messages, texts, locale, say, fail };

  return (
    <div className="flex min-w-0 max-w-2xl flex-col gap-6">
      {/* Always in the page, so a screen reader hears what an action did. */}
      <output
        aria-live="polite"
        className={`block ${note.error ? 'text-red-800' : ''}`}
      >
        {note.text}
      </output>
      <PasswordCard
        context={context}
        user={user}
        onChanged={() => {
          void loadSessions();
          void loadDevices();
        }}
      />
      <SessionsCard
        context={context}
        sessions={sessions}
        reload={loadSessions}
      />
      <DevicesCard context={context} devices={devices} reload={loadDevices} />
      <TwoFactorCard context={context} state={factor} reload={loadFactor} />
    </div>
  );
}
