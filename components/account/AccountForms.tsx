'use client';

import {
  ArrowLeft,
  Check,
  KeyRound,
  LogIn,
  RotateCcw,
  Send,
  UserPlus,
} from 'lucide-react';
import qrcode from 'qrcode-generator';
import {
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useId,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  PASSWORD_RULES,
  type PasswordContext,
  type PasswordRule,
} from '@/lib/account/passwordPolicy';
import {
  type AccountFailure,
  checkReset,
  confirm,
  enroll,
  forgotPassword,
  login,
  register,
  resetPassword,
  verify,
} from '@/lib/api/accountClient';
import { fill } from '@/lib/catalog/format';
import { writeLocaleCookie } from '@/lib/i18n/localePreference';
import { routeFor } from '@/lib/routes';
import { NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { TextField } from '../ui/TextField';
import { LanguageField, type PreferredLocale } from './LanguageField';
import {
  NewPasswordFields,
  newPasswordReady,
  PasswordField,
} from './PasswordFields';
import { Button } from '../ui/Button';

/** The `account` texts. */
type AccountMessages = Messages['account'];

/** Where a challenge's code comes from. */
export type Channel = 'email' | 'authenticator';

/** A code as the API accepts it: 6 digits, or 8 for a backup code. */
const CODE = /^(?:\d{6}|\d{8})$/;

const LINK_BUTTON = 'tap-target text-sm underline underline-offset-4';

/**
 * A read that failed (a list, a link's check), announced to assistive technology. The result of an
 * action never goes here: it goes to {@link FormNotice} (FC 100 F2).
 */
export function FormAlert({ text }: Readonly<{ text: string | null }>) {
  return text ? (
    <p role="alert" className="font-medium text-red-800">
      {text}
    </p>
  ) : null;
}

/**
 * The notice of an account form (FC 100 F2): what is being done and for whom while the API
 * answers, then its refusal, which the person closes; nothing while there is none.
 *
 * @param notice - What to say, or null.
 * @param dismissLabel - Accessible name of the close button.
 * @param onDismiss - Closes the notice.
 */
function FormNotice({
  notice,
  dismissLabel,
  onDismiss,
}: Readonly<{
  notice: NoticeState;
  dismissLabel: string;
  onDismiss: () => void;
}>) {
  return (
    <NoticeSlot
      notice={notice}
      dismissLabel={dismissLabel}
      onDismiss={onDismiss}
      // A confirmation here tells the person what to do next: it waits until they close it.
      autoDismissMs={null}
    />
  );
}

/** The text of a failure. */
export function failureText(
  messages: AccountMessages,
  reason: AccountFailure
): string {
  return messages.errors[reason];
}

/**
 * Sign-in with e-mail and password (step one): opens the challenge whose code comes next, or
 * signs a buyer straight in on a device remembered for 30 days (Enmienda 1, E2).
 *
 * @param messages - `account` texts.
 * @param initialEmail - The e-mail just registered, if any.
 * @param notice - What the area has to say above the form (a sign-up or a reset that went
 *   through, a session that could not be read), if anything.
 * @param onDismissNotice - Closes that notice.
 * @param onChallenge - Called with the open challenge.
 * @param onSignedIn - The session is open without a code (trusted device).
 * @param onRegister - Switches to the sign-up form.
 * @param onForgot - Switches to «¿Olvidaste tu contraseña?» (FC 042), with the e-mail typed.
 */
export function SignInForm({
  messages,
  initialEmail,
  notice,
  onDismissNotice,
  onChallenge,
  onSignedIn,
  onRegister,
  onForgot,
}: Readonly<{
  messages: AccountMessages;
  initialEmail: string;
  notice: NoticeState;
  onDismissNotice: () => void;
  onChallenge: (challenge: {
    challengeId: string;
    channel: Channel;
    email: string;
  }) => void;
  onSignedIn: () => void;
  onRegister: () => void;
  onForgot: (email: string) => void;
}>) {
  const base = useId();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  // The form is prerendered so it shows at once (322_AN), but React only owns it once it has
  // hydrated: until then its fields stay disabled, so nothing typed is lost and nothing is sent
  // natively (FC 035 T1.1, the same guard as the catalog filters).
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || !password) {
      setNote({ tone: 'error', text: messages.errors.required });
      return;
    }
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(messages.signIn.workingNotice, { email: email.trim() }),
    });
    const result = await login({ email, password });
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(messages, result.reason) });
      return;
    }
    const answer = result.data;
    if ('status' in answer) onSignedIn();
    else
      onChallenge({
        challengeId: answer.challengeId,
        channel: answer.channel,
        email: email.trim(),
      });
  }

  return (
    // method="post": even a native submission could never put the password in the URL.
    <form
      noValidate
      method="post"
      onSubmit={submit}
      className="flex max-w-md flex-col gap-4"
    >
      <h2 className="text-2xl font-semibold">{messages.signIn.title}</h2>
      <p className="text-petroleo/80">{messages.signIn.intro}</p>
      {/* The form's own notice takes the place of the area's: one notice at a time. */}
      <FormNotice
        notice={note ?? notice}
        dismissLabel={messages.dismiss}
        onDismiss={() => {
          setNote(null);
          onDismissNotice();
        }}
      />
      <fieldset disabled={!hydrated} className="contents">
        <TextField
          id={`${base}-email`}
          label={messages.signIn.email}
          {...messages.fields.email}
          exampleLabel={messages.exampleLabel}
          input={{
            type: 'email',
            autoComplete: 'username',
            maxLength: 255,
            value: email,
            onChange: (event) => setEmail(event.target.value),
          }}
        />
        <PasswordField
          id={`${base}-password`}
          label={messages.signIn.password}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          toggle={messages.password}
          hint={messages.password.fields.current}
          exampleLabel={messages.exampleLabel}
        />
        <Button icon={LogIn} type="submit" disabled={busy} variant="primary">
          {busy ? messages.signIn.submitting : messages.signIn.submit}
        </Button>
        <Button
          icon={KeyRound}
          type="button"
          onClick={() => onForgot(email.trim())}
          variant="link"
        >
          {messages.signIn.forgot}
        </Button>
        <Button
          icon={UserPlus}
          type="button"
          onClick={onRegister}
          variant="link"
        >
          {messages.signIn.toRegister}
        </Button>
      </fieldset>
    </form>
  );
}

/**
 * Every rule of the policy. Sign-up knows the e-mail and name as they are typed; reset learns them
 * from `reset-password/check` (Enmienda 2), so both forms check all seven.
 */
const ALL_RULES: readonly PasswordRule[] = PASSWORD_RULES;

/**
 * Sign-up of a buyer account (FC 042 Enmienda 1). The password is typed twice, each field with its
 * eye, and the live list under them shows every rule met or missing; «Crear cuenta» turns on
 * only when all are met and both match (T1.4). The repetition never leaves the browser (T2.7).
 * The API answers the same whether the e-mail existed or not, so the form says the same too, and
 * goes back to sign-in with the e-mail filled in.
 *
 * @param messages - `account` texts.
 * @param locale - Language of the page; the language of the new account's mail starts as this one.
 * @param onRegistered - Called with the e-mail after the API accepted.
 * @param onSignIn - Switches back to the sign-in form.
 */
export function RegisterForm({
  messages,
  locale,
  onRegistered,
  onSignIn,
}: Readonly<{
  messages: AccountMessages;
  /** The language of the page: the one the language selector starts with (FC 067 T2.3). */
  locale: Locale;
  onRegistered: (email: string) => void;
  onSignIn: () => void;
}>) {
  const base = useId();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [preferredLocale, setPreferredLocale] =
    useState<PreferredLocale>(locale);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const context = { email, fullName };
  const ready = newPasswordReady(password, repeated, context, ALL_RULES);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fullName.trim() || !email.trim()) {
      setNote({ tone: 'error', text: messages.errors.required });
      return;
    }
    // FC 055 T2.2: only identity is asked; the postal code is given with an address of the account.
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(messages.register.workingNotice, { email: email.trim() }),
    });
    const result = await register({
      email,
      password,
      fullName,
      preferredLocale,
    });
    setBusy(false);
    if (result.ok) {
      // FC 092 T2.2: the language chosen at sign-up is the one the site remembers.
      writeLocaleCookie(preferredLocale);
      onRegistered(email.trim());
      return;
    }
    setNote({ tone: 'error', text: failureText(messages, result.reason) });
  }

  return (
    <form
      noValidate
      method="post"
      onSubmit={submit}
      className="flex max-w-md flex-col gap-4"
    >
      <h2 className="text-2xl font-semibold">{messages.register.title}</h2>
      <p className="text-petroleo/80">{messages.register.intro}</p>
      <FormNotice
        notice={note}
        dismissLabel={messages.dismiss}
        onDismiss={() => setNote(null)}
      />
      <TextField
        id={`${base}-name`}
        label={messages.register.fullName}
        {...messages.fields.fullName}
        exampleLabel={messages.exampleLabel}
        input={{
          autoComplete: 'name',
          maxLength: 150,
          value: fullName,
          onChange: (event) => setFullName(event.target.value),
        }}
      />
      <TextField
        id={`${base}-email`}
        label={messages.register.email}
        {...messages.fields.email}
        exampleLabel={messages.exampleLabel}
        input={{
          type: 'email',
          autoComplete: 'email',
          maxLength: 255,
          value: email,
          onChange: (event) => setEmail(event.target.value),
        }}
      />
      <LanguageField
        id={`${base}-language`}
        texts={messages.language}
        exampleLabel={messages.exampleLabel}
        value={preferredLocale}
        onChange={setPreferredLocale}
      />
      <NewPasswordFields
        id={base}
        labels={{
          password: messages.register.password,
          confirm: messages.register.confirm,
        }}
        password={password}
        confirm={repeated}
        onPassword={setPassword}
        onConfirm={setRepeated}
        context={context}
        rules={ALL_RULES}
        texts={messages.password}
        exampleLabel={messages.exampleLabel}
      />
      {/* FC 081 (LFPDPPP 16-II): the simplified notice, before the data are sent. It opens in a
          new tab so what was typed stays. */}
      <p className="text-sm text-petroleo/80">
        {messages.register.privacyNotice.before}
        <a
          href={routeFor('privacy', locale)}
          target="_blank"
          rel="noopener"
          className="underline"
        >
          {messages.register.privacyNotice.link}
        </a>
        {messages.register.privacyNotice.after}
      </p>
      <Button
        icon={UserPlus}
        type="submit"
        disabled={busy || !ready}
        variant="primary"
      >
        {busy ? messages.register.submitting : messages.register.submit}
      </Button>
      <Button icon={LogIn} type="button" onClick={onSignIn} variant="link">
        {messages.register.toSignIn}
      </Button>
    </form>
  );
}

/**
 * «¿Olvidaste tu contraseña?» (FC 042 T1.1): the e-mail of the account, for a 15-minute link.
 * The API answers the same whether the e-mail has an account or not, and so does this form.
 *
 * @param messages - `account` texts.
 * @param initialEmail - The e-mail already typed in the sign-in form.
 * @param notice - Why the form opened by itself (a reset link with no usable token, FC 062), if so.
 * @param onSignIn - Back to the sign-in form.
 */
export function ForgotForm({
  messages,
  initialEmail,
  notice,
  onSignIn,
}: Readonly<{
  messages: AccountMessages;
  initialEmail: string;
  notice?: string;
  onSignIn: () => void;
}>) {
  const base = useId();
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  // Why the form opened by itself is said in the same place as what the form does.
  const [note, setNote] = useState<NoticeState>(
    notice === undefined ? null : { tone: 'error', text: notice }
  );

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = email.trim();
    if (!typed) {
      setNote({ tone: 'error', text: messages.errors.required });
      return;
    }
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(messages.forgot.workingNotice, { email: typed }),
    });
    const result = await forgotPassword(email);
    setBusy(false);
    setNote(
      result.ok
        ? {
            tone: 'success',
            text: fill(messages.forgot.sent, { email: typed }),
          }
        : { tone: 'error', text: failureText(messages, result.reason) }
    );
  }

  return (
    <form
      noValidate
      method="post"
      onSubmit={submit}
      className="flex max-w-md flex-col gap-4"
    >
      <h2 className="text-2xl font-semibold">{messages.forgot.title}</h2>
      <p className="text-petroleo/80">{messages.forgot.intro}</p>
      <FormNotice
        notice={note}
        dismissLabel={messages.dismiss}
        onDismiss={() => setNote(null)}
      />
      <TextField
        id={`${base}-email`}
        label={messages.forgot.email}
        {...messages.fields.email}
        exampleLabel={messages.exampleLabel}
        input={{
          type: 'email',
          autoComplete: 'username',
          maxLength: 255,
          value: email,
          onChange: (event) => setEmail(event.target.value),
        }}
      />
      <Button icon={Send} type="submit" disabled={busy} variant="primary">
        {busy ? messages.forgot.submitting : messages.forgot.submit}
      </Button>
      <Button icon={ArrowLeft} type="button" onClick={onSignIn} variant="link">
        {messages.forgot.back}
      </Button>
    </form>
  );
}

/**
 * The page of the mailed link (FC 042 T1.2). It first asks `reset-password/check` whose account
 * the link resets (Enmienda 2, T1.5) and names it; then the new password twice, with the eyes and
 * the live list of all 8 lines, `personal` checked against that account (T2.7). The API checks the
 * link again, spends it and ends every session; a spent or expired link offers to ask for another.
 *
 * @param messages - `account` texts.
 * @param token - The token of the link, already taken out of the address bar.
 * @param invite - The link is a staff invitation (FC 100 T1.3): the page welcomes the person and,
 *   when the link no longer works, tells them to ask for it to be resent.
 * @param onDone - The password changed: back to sign-in with a notice.
 * @param onForgot - Ask for another link.
 */
export function ResetForm({
  messages,
  token,
  invite = false,
  onDone,
  onForgot,
}: Readonly<{
  messages: AccountMessages;
  token: string;
  invite?: boolean;
  onDone: (email: string) => void;
  onForgot: () => void;
}>) {
  const base = useId();
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [busy, setBusy] = useState(false);
  /** Why the link could not be read. */
  const [error, setError] = useState<AccountFailure | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  /** The save was refused because the link no longer works: offer another. */
  const [spent, setSpent] = useState(false);
  const [account, setAccount] = useState<PasswordContext | null>(null);
  const ready =
    account !== null &&
    newPasswordReady(password, repeated, account, ALL_RULES);

  useEffect(() => {
    let live = true;
    void checkReset(token).then((result) => {
      if (!live) return;
      if (result.ok) setAccount(result.data);
      else setError(result.reason);
    });
    return () => {
      live = false;
    };
  }, [token]);

  /** The words of a refusal: an invitation that no longer works says to ask for it again. */
  const refusal = (reason: AccountFailure) =>
    invite && reason === 'RESET_TOKEN_INVALID'
      ? messages.reset.welcomeExpired
      : failureText(messages, reason);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    // The button only turns on once the link named its account.
    const { email } = account as PasswordContext;
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(messages.reset.workingNotice, { email }),
    });
    const result = await resetPassword({ token, password });
    setBusy(false);
    if (result.ok) onDone(email);
    else {
      setNote({ tone: 'error', text: refusal(result.reason) });
      setSpent(result.reason === 'RESET_TOKEN_INVALID');
    }
  }

  return (
    <form
      noValidate
      method="post"
      onSubmit={submit}
      className="flex max-w-md flex-col gap-4"
    >
      <h2 className="text-2xl font-semibold">
        {invite ? messages.reset.welcomeTitle : messages.reset.title}
      </h2>
      <p className="text-petroleo/80">
        {invite ? messages.reset.welcomeIntro : messages.reset.intro}
      </p>
      <FormAlert text={error && refusal(error)} />
      <FormNotice
        notice={note}
        dismissLabel={messages.dismiss}
        onDismiss={() => setNote(null)}
      />
      {account === null && error === null && (
        <output className="block">{messages.reset.checking}</output>
      )}
      {account && (
        <>
          <p className="font-medium break-all">
            {fill(messages.reset.account, { email: account.email })}
          </p>
          <NewPasswordFields
            id={base}
            labels={{
              password: messages.reset.password,
              confirm: messages.reset.confirm,
            }}
            password={password}
            confirm={repeated}
            onPassword={setPassword}
            onConfirm={setRepeated}
            context={account}
            rules={ALL_RULES}
            texts={messages.password}
            exampleLabel={messages.exampleLabel}
          />
          <Button
            icon={KeyRound}
            type="submit"
            disabled={busy || !ready}
            variant="primary"
          >
            {busy ? messages.reset.submitting : messages.reset.submit}
          </Button>
        </>
      )}
      {(spent || error === 'RESET_TOKEN_INVALID') && (
        <Button icon={Send} type="button" onClick={onForgot} variant="link">
          {messages.reset.again}
        </Button>
      )}
    </form>
  );
}

/** One code input with its submit button, shared by the second-factor steps. */
function CodeInput({
  id,
  label,
  messages,
  value,
  onChange,
  busy,
  submit,
  submitting,
  before,
}: Readonly<{
  id: string;
  label: string;
  messages: AccountMessages;
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
  submit: string;
  submitting: string;
  /** Shown between the input and the button. */
  before?: ReactNode;
}>) {
  return (
    <>
      <TextField
        id={id}
        label={label}
        {...messages.fields.code}
        exampleLabel={messages.exampleLabel}
        input={{
          inputMode: 'numeric',
          autoComplete: 'one-time-code',
          maxLength: 8,
          value,
          onChange: (event) =>
            onChange(event.target.value.replaceAll(/\D/g, '')),
        }}
      />
      {before}
      <Button icon={Check} type="submit" disabled={busy} variant="primary">
        {busy ? submitting : submit}
      </Button>
    </>
  );
}

/**
 * Step two: the code of the challenge, from the mailbox or the authenticator (or a backup code).
 *
 * @param messages - `account` texts.
 * @param challenge - The open challenge and where its code comes from.
 * @param onSignedIn - The session is open.
 * @param onEnroll - Staff passed the mailed code and must now enrol the authenticator.
 * @param onRestart - Back to the sign-in form.
 */
export function CodeForm({
  messages,
  challenge,
  onSignedIn,
  onEnroll,
  onRestart,
}: Readonly<{
  messages: AccountMessages;
  challenge: { challengeId: string; channel: Channel; email: string };
  onSignedIn: () => void;
  onEnroll: () => void;
  onRestart: () => void;
}>) {
  const base = useId();
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const byMail = challenge.channel === 'email';

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!CODE.test(code)) {
      setNote({ tone: 'error', text: messages.errors.codeFormat });
      return;
    }
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(messages.code.workingNotice, { email: challenge.email }),
    });
    const result = await verify({
      challengeId: challenge.challengeId,
      code,
      // Only the mailed code offers it: staff sign in with the authenticator and are never remembered.
      ...(byMail && remember ? { rememberDevice: true } : {}),
    });
    setBusy(false);
    if (result.ok) onSignedIn();
    else if (result.reason === 'TOTP_NOT_ENROLLED') onEnroll();
    else setNote({ tone: 'error', text: failureText(messages, result.reason) });
  }

  return (
    <form noValidate onSubmit={submit} className="flex max-w-md flex-col gap-4">
      <h2 className="text-2xl font-semibold">
        {byMail ? messages.code.titleEmail : messages.code.titleAuthenticator}
      </h2>
      <p className="text-petroleo/80">
        {byMail
          ? fill(messages.code.hintEmail, { email: challenge.email })
          : messages.code.hintAuthenticator}
      </p>
      <FormNotice
        notice={note}
        dismissLabel={messages.dismiss}
        onDismiss={() => setNote(null)}
      />
      <CodeInput
        id={`${base}-code`}
        label={messages.code.label}
        messages={messages}
        value={code}
        onChange={setCode}
        busy={busy}
        submit={messages.code.submit}
        submitting={messages.code.submitting}
        before={
          byMail && (
            <div className="flex flex-col gap-1">
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                  aria-describedby={`${base}-remember-hint`}
                  className="size-5 accent-petroleo"
                />
                {messages.code.remember}
              </label>
              <p
                id={`${base}-remember-hint`}
                className="text-sm text-petroleo/80"
              >
                {messages.code.rememberHint}
              </p>
            </div>
          )
        }
      />
      <Button icon={RotateCcw} type="button" onClick={onRestart} variant="link">
        {messages.code.restart}
      </Button>
    </form>
  );
}

/** The QR code of an `otpauth://` URI, as an image the CSP allows (`img-src data:`). */
function qrImage(uri: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(uri);
  qr.make();
  return qr.createDataURL(5, 16);
}

/**
 * Staff and admin turn the authenticator on (T2.1a): the secret as a QR code, as text and as a
 * link for an app on the same device, then its first code. Confirming signs in.
 *
 * @param messages - `account` texts.
 * @param challengeId - The challenge that passed the mailed code.
 * @param onConfirmed - Called with the 8 backup codes, shown once.
 * @param onRestart - Back to the sign-in form.
 */
export function EnrollForm({
  messages,
  challengeId,
  onConfirmed,
  onRestart,
}: Readonly<{
  messages: AccountMessages;
  challengeId: string;
  onConfirmed: (backupCodes: string[]) => void;
  onRestart: () => void;
}>) {
  const base = useId();
  const [secret, setSecret] = useState<{
    secret: string;
    otpauthUri: string;
  } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  /** Why the secret could not be prepared. */
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<NoticeState>(null);

  useEffect(() => {
    let live = true;
    void enroll(challengeId).then((result) => {
      if (!live) return;
      if (result.ok) setSecret(result.data);
      else setError(failureText(messages, result.reason));
    });
    return () => {
      live = false;
    };
  }, [challengeId, messages]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setNote({ tone: 'error', text: messages.errors.codeFormat });
      return;
    }
    setBusy(true);
    setNote({ tone: 'pending', text: messages.enroll.workingNotice });
    const result = await confirm({ challengeId, code });
    setBusy(false);
    if (result.ok) onConfirmed(result.data.backupCodes);
    else setNote({ tone: 'error', text: failureText(messages, result.reason) });
  }

  return (
    <form noValidate onSubmit={submit} className="flex max-w-md flex-col gap-4">
      <h2 className="text-2xl font-semibold">{messages.enroll.title}</h2>
      <p className="text-petroleo/80">{messages.enroll.intro}</p>
      <FormAlert text={error} />
      <FormNotice
        notice={note}
        dismissLabel={messages.dismiss}
        onDismiss={() => setNote(null)}
      />
      {secret ? (
        <div className="flex flex-col gap-3">
          <p>{messages.enroll.scan}</p>
          <img
            src={qrImage(secret.otpauthUri)}
            alt={messages.enroll.qrAlt}
            width={200}
            height={200}
            className="rounded-md border border-petroleo/20 bg-white p-2"
          />
          <p className="text-sm">{messages.enroll.manual}</p>
          <code className="rounded-md bg-arena/40 px-3 py-2 font-mono break-all">
            {secret.secret}
          </code>
          <a href={secret.otpauthUri} className={LINK_BUTTON}>
            {messages.enroll.openApp}
          </a>
          <CodeInput
            id={`${base}-code`}
            label={messages.enroll.label}
            messages={messages}
            value={code}
            onChange={setCode}
            busy={busy}
            submit={messages.enroll.submit}
            submitting={messages.enroll.submitting}
          />
        </div>
      ) : (
        <output className="block">{messages.enroll.loading}</output>
      )}
      <Button icon={RotateCcw} type="button" onClick={onRestart} variant="link">
        {messages.code.restart}
      </Button>
    </form>
  );
}

/**
 * The 8 backup codes, shown this once after the authenticator is turned on.
 *
 * @param messages - `account` texts.
 * @param codes - The codes.
 * @param onContinue - The person saved them.
 */
export function BackupCodes({
  messages,
  codes,
  onContinue,
}: Readonly<{
  messages: AccountMessages;
  codes: readonly string[];
  onContinue: () => void;
}>) {
  return (
    <section className="flex max-w-md flex-col gap-4">
      <h2 className="text-2xl font-semibold">{messages.backup.title}</h2>
      <p className="text-petroleo/80">{messages.backup.intro}</p>
      <ul
        aria-label={messages.backup.listLabel}
        className="grid grid-cols-2 gap-2 font-mono"
      >
        {codes.map((code) => (
          <li key={code} className="rounded-md bg-arena/40 px-3 py-2">
            {code}
          </li>
        ))}
      </ul>
      <Button icon={Check} type="button" onClick={onContinue} variant="primary">
        {messages.backup.continue}
      </Button>
    </section>
  );
}
