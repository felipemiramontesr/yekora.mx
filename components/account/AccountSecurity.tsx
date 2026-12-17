'use client';

import {
  Check,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  ShieldCheck,
  ShieldOff,
  X,
} from 'lucide-react';
import qrcode from 'qrcode-generator';
import {
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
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
import { NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { TextField } from '../ui/TextField';
import { FormAlert } from './AccountForms';
import {
  NewPasswordFields,
  newPasswordReady,
  PasswordField,
} from './PasswordFields';
import { Card, Modal, SECTION_LINK } from './sectionParts';
import { Button } from '../ui/Button';
import { EmptyList } from '../ui/DataTable';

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

/** What every card needs: its texts and the account it acts on. */
interface CardContext {
  messages: Messages['account'];
  texts: Texts;
  locale: Locale;
  /** The e-mail of the signed-in account, which each notice names. */
  email: string;
}

/**
 * The notice of one card or dialog (FC 100 F2): what is being done and to what while the API
 * answers, then what it did or why it refused, beside the controls that asked for it.
 */
function CardNotice({
  context,
  note,
  onDismiss,
}: Readonly<{
  context: CardContext;
  note: NoticeState;
  onDismiss: () => void;
}>) {
  return (
    <NoticeSlot
      notice={note}
      dismissLabel={context.texts.dismiss}
      onDismiss={onDismiss}
    />
  );
}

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
  const { messages, texts, email } = context;
  const base = useId();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const personal = { email: user.email, fullName: user.fullName };
  const ready =
    current !== '' &&
    newPasswordReady(password, confirm, personal, PASSWORD_RULES);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(texts.password.workingNotice, { email }),
    });
    const result = await changePassword({
      currentPassword: current,
      newPassword: password,
      confirmPassword: confirm,
    });
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: texts.errors[result.reason] });
      return;
    }
    setCurrent('');
    setPassword('');
    setConfirm('');
    setNote({ tone: 'success', text: fill(texts.password.done, { email }) });
    onChanged();
  }

  return (
    <Card title={texts.password.title}>
      <p className="text-petroleo/80">{texts.password.intro}</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <CardNotice
          context={context}
          note={note}
          onDismiss={() => setNote(null)}
        />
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
        <Button
          icon={KeyRound}
          type="submit"
          disabled={!ready || busy}
          variant="primary"
          className="self-start"
        >
          {busy ? texts.working : texts.password.submit}
        </Button>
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

/** What a one-click action says while it runs and once it is done. */
interface ActionWords {
  working: string;
  done: string;
}

/** A one-click action of a list: says what it does and what it did, then reads the list again. */
function useAction({ texts }: CardContext, reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  async function run(
    action: () => ReturnType<typeof closeSession>,
    words: ActionWords
  ) {
    setBusy(true);
    setNote({ tone: 'pending', text: words.working });
    const result = await action();
    setNote(
      result.ok
        ? { tone: 'success', text: words.done }
        : { tone: 'error', text: texts.errors[result.reason] }
    );
    await reload();
    setBusy(false);
  }
  return { busy, run, note, dismiss: () => setNote(null) };
}

/** The words of an action on one session or device, which name it. */
function aboutOne(
  context: CardContext,
  userAgent: string | null,
  working: string,
  done: string
): ActionWords {
  const device = deviceName(userAgent, context.texts.unknownDevice);
  return { working: fill(working, { device }), done: fill(done, { device }) };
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
  const { busy, run, note, dismiss } = useAction(context, reload);

  return (
    <Card title={texts.sessions.title}>
      <p className="text-petroleo/80">{texts.sessions.intro}</p>
      <CardNotice context={context} note={note} onDismiss={dismiss} />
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
                <Button
                  icon={LogOut}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => closeSession(session.id),
                      aboutOne(
                        context,
                        session.userAgent,
                        texts.sessions.closingNotice,
                        texts.sessions.closed
                      )
                    )
                  }
                  aria-label={`${texts.sessions.close}: ${deviceName(session.userAgent, texts.unknownDevice)}, ${moment(session.createdAt, context.locale)}`}
                  variant="link"
                  className="self-start"
                >
                  {texts.sessions.close}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {sessions?.some((session) => !session.isCurrent) && (
        <Button
          icon={LogOut}
          type="button"
          disabled={busy}
          onClick={() =>
            void run(closeOtherSessions, {
              working: texts.sessions.closingOthersNotice,
              done: texts.sessions.closedOthers,
            })
          }
          variant="primary"
          className="self-start"
        >
          {texts.sessions.closeOthers}
        </Button>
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
  const { busy, run, note, dismiss } = useAction(context, reload);

  return (
    <Card title={texts.devices.title}>
      <p className="text-petroleo/80">{texts.devices.intro}</p>
      <CardNotice context={context} note={note} onDismiss={dismiss} />
      {devices === null && <output className="block">{texts.loading}</output>}
      {devices?.length === 0 && (
        <EmptyList>
          <p>{texts.devices.empty}</p>
        </EmptyList>
      )}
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
            <Button
              icon={MonitorSmartphone}
              type="button"
              disabled={busy}
              onClick={() =>
                void run(
                  () => forgetDevice(device.id),
                  aboutOne(
                    context,
                    device.userAgent,
                    texts.devices.forgettingNotice,
                    texts.devices.forgotten
                  )
                )
              }
              aria-label={`${texts.devices.forget}: ${deviceName(device.userAgent, texts.unknownDevice)}, ${moment(device.createdAt, locale)}`}
              variant="link"
              className="self-start"
            >
              {texts.devices.forget}
            </Button>
          </li>
        ))}
      </ul>
      {devices !== null && devices.length > 0 && (
        <Button
          icon={MonitorSmartphone}
          type="button"
          disabled={busy}
          onClick={() =>
            void run(forgetAllDevices, {
              working: texts.devices.forgettingAllNotice,
              done: texts.devices.forgottenAll,
            })
          }
          variant="primary"
          className="self-start"
        >
          {texts.devices.forgetAll}
        </Button>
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
      <Button
        icon={Check}
        type="button"
        onClick={onClose}
        variant="primary"
        className="self-start"
      >
        {backup.continue}
      </Button>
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
  const { messages, texts, email } = context;
  const base = useId();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(texts.twoFactor.enablingNotice, { email }),
    });
    const result = await enableTotp(code);
    setBusy(false);
    if (result.ok) onCodes(result.data.backupCodes);
    else setNote({ tone: 'error', text: texts.errors[result.reason] });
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
      <a href={secret.otpauthUri} className={SECTION_LINK}>
        {messages.enroll.openApp}
      </a>
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <CardNotice
          context={context}
          note={note}
          onDismiss={() => setNote(null)}
        />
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
          <Button
            icon={ShieldCheck}
            type="submit"
            disabled={busy || !/^\d{6}$/.test(code)}
            variant="primary"
            className="self-start"
          >
            {busy ? texts.working : messages.enroll.submit}
          </Button>
          <Button
            icon={X}
            type="button"
            onClick={onClose}
            variant="link"
            className="self-start"
          >
            {texts.cancel}
          </Button>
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
  const { messages, texts, email } = context;
  const base = useId();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const off = kind === 'disable';
  const words = off ? texts.twoFactor.disable : texts.twoFactor.codes;
  const ready = password !== '' && (!off || /^(?:\d{6}|\d{8})$/.test(code));
  const refused = (reason: SecurityFailure) => {
    setNote({ tone: 'error', text: texts.errors[reason] });
    setBusy(false);
  };

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNote({ tone: 'pending', text: fill(words.workingNotice, { email }) });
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
        <CardNotice
          context={context}
          note={note}
          onDismiss={() => setNote(null)}
        />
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
          <Button
            icon={Check}
            type="submit"
            disabled={busy || !ready}
            variant="primary"
            className="self-start"
          >
            {busy ? texts.working : words.submit}
          </Button>
          <Button
            icon={X}
            type="button"
            onClick={onClose}
            variant="link"
            className="self-start"
          >
            {texts.cancel}
          </Button>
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
  const { texts, email } = context;
  const words = texts.twoFactor;
  const [open, setOpen] = useState<OpenDialog>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const close = () => setOpen(null);
  /** The codes are shown once; the card keeps saying what was done once they are closed. */
  const shown = (done: string) => (codes: string[]) => {
    setNote({ tone: 'success', text: fill(done, { email }) });
    setOpen({ kind: 'shown', codes });
    void reload();
  };

  async function start() {
    if (busy) return;
    setBusy(true);
    setNote({ tone: 'pending', text: words.preparingNotice });
    const result = await setupTotp();
    setBusy(false);
    if (result.ok) {
      setNote(null);
      setOpen({ kind: 'enable', secret: result.data });
    } else setNote({ tone: 'error', text: texts.errors[result.reason] });
  }

  return (
    <Card title={words.title}>
      <CardNotice
        context={context}
        note={note}
        onDismiss={() => setNote(null)}
      />
      {state === null ? (
        <output className="block">{texts.loading}</output>
      ) : (
        <>
          <p className="font-medium">{state.enabled ? words.on : words.off}</p>
          {state.enabled ? (
            <div className="flex flex-wrap gap-3">
              <Button
                icon={KeyRound}
                type="button"
                onClick={() => setOpen({ kind: 'codes' })}
                variant="primary"
                className="self-start"
              >
                {words.codes.open}
              </Button>
              {!state.mandatory && (
                <Button
                  icon={ShieldOff}
                  type="button"
                  onClick={() => setOpen({ kind: 'disable' })}
                  variant="link"
                  className="self-start"
                >
                  {words.disable.open}
                </Button>
              )}
            </div>
          ) : (
            // Never `disabled`: a disabled button loses the focus the dialog gives back.
            <Button
              icon={ShieldCheck}
              type="button"
              aria-disabled={busy}
              onClick={() => void start()}
              variant="primary"
              className="self-start"
            >
              {words.enable}
            </Button>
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
          onCodes={shown(words.enabled)}
          onClose={close}
        />
      )}
      {(open?.kind === 'disable' || open?.kind === 'codes') && (
        <ConfirmDialog
          context={context}
          kind={open.kind}
          onDisabled={() => {
            close();
            setNote({
              tone: 'success',
              text: fill(words.disable.done, { email }),
            });
            void reload();
          }}
          onCodes={shown(words.codes.done)}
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
  /** Why a list could not be read; what an action did is said in its own card. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [factor, setFactor] = useState<SecondFactor | null>(null);

  const fail = useCallback(
    (reason: SecurityFailure) => setLoadError(texts.errors[reason]),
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

  const context = { messages, texts, locale, email: user.email };

  return (
    <div className="flex min-w-0 max-w-2xl flex-col gap-6">
      <FormAlert text={loadError} />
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
