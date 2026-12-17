'use client';

import { Download, House, UserX, X } from 'lucide-react';
import {
  type MouseEvent,
  type SubmitEvent,
  useEffect,
  useId,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { type AccountView, accountPath } from '@/lib/account/accountPaths';
import { forgetSession } from '@/lib/account/headerSession';
import { CANCELLATION_PHRASE } from '@/lib/account/privacyTypes';
import {
  cancelAccount,
  downloadData,
  type PrivacyFailure,
  readPreferences,
  savePreferences,
} from '@/lib/api/accountPrivacyClient';
import { readTwoFactor } from '@/lib/api/accountSecurityClient';
import { fill } from '@/lib/catalog/format';
import { TextField } from '../ui/TextField';
import { ActionNotice, NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { FormAlert } from './AccountForms';
import { PasswordField } from './PasswordFields';
import { Card, Modal, SECTION_LINK } from './sectionParts';
import { Button } from '../ui/Button';

/** `account.privacy` texts. */
type Texts = Messages['account']['privacy'];

/** What the API can say is still open, with the word the page has for it. */
const STILL_OPEN = [
  ['hasActiveOrders', 'orders'],
  ['hasOpenReturns', 'returns'],
  ['hasPendingInvoices', 'invoices'],
] as const;

/** The words of a refusal: by its code, or what is still open of the account (T2.7). */
function failureText(texts: Texts, reason: PrivacyFailure): string {
  if (typeof reason === 'string') return texts.errors[reason];
  const open = STILL_OPEN.filter(([flag]) => reason.pending[flag]).map(
    ([, word]) => texts.stillOpen[word]
  );
  return fill(texts.stillOpen.intro, { list: open.join(', ') });
}

/** Hands the browser a file with the copy of one's data. */
function saveFile(name: string, content: unknown): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Card 1: access and portability, the copy of one's data. */
function CopyCard({ texts }: Readonly<{ texts: Texts }>) {
  const words = texts.copy;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);

  async function download() {
    if (busy) return;
    setBusy(true);
    setNote({ tone: 'pending', text: words.preparing });
    const result = await downloadData();
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    saveFile(words.fileName, result.data);
    setNote({
      tone: 'success',
      text: fill(words.done, { file: words.fileName }),
    });
  }

  return (
    <Card title={words.title}>
      <p className="text-petroleo/80">{words.intro}</p>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      <Button
        icon={Download}
        type="button"
        aria-disabled={busy}
        onClick={() => void download()}
        variant="primary"
        className="self-start"
      >
        {words.button}
      </Button>
    </Card>
  );
}

/** Card 2: the consent to marketing mail, off unless the person turns it on (T2.3). */
function ConsentCard({
  texts,
  locale,
}: Readonly<{ texts: Texts; locale: Locale }>) {
  const words = texts.consent;
  const id = useId();
  const [state, setState] = useState<{
    marketingOptIn: boolean;
    consentedAt: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  /** Why the preference could not be read. */
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<NoticeState>(null);

  useEffect(() => {
    void readPreferences().then((result) => {
      if (result.ok) setState(result.data);
      else setError(failureText(texts, result.reason));
    });
  }, [texts]);

  async function change(next: boolean) {
    if (busy) return;
    setBusy(true);
    setNote({ tone: 'pending', text: words.workingNotice });
    const result = await savePreferences(next);
    setBusy(false);
    if (result.ok) {
      setState(result.data);
      const done = result.data.marketingOptIn
        ? words.turnedOn
        : words.turnedOff;
      setNote({ tone: 'success', text: done });
    } else setNote({ tone: 'error', text: failureText(texts, result.reason) });
  }

  const on = state?.marketingOptIn ?? false;
  return (
    <Card title={words.title}>
      <p id={`${id}-about`} className="text-petroleo/80">
        {words.intro}
      </p>
      <FormAlert text={error} />
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      {state === null ? (
        <output className="block">{texts.loading}</output>
      ) : (
        <>
          <Button
            type="button"
            role="switch"
            aria-checked={on}
            aria-disabled={busy}
            aria-describedby={`${id}-about`}
            onClick={() => void change(!on)}
            variant="ghost"
            className="self-start"
          >
            <span
              aria-hidden="true"
              className={`flex h-7 w-12 items-center rounded-full p-1 ${on ? 'justify-end bg-petroleo' : 'justify-start bg-petroleo/40'}`}
            >
              <span className="h-5 w-5 rounded-full bg-white" />
            </span>
            {words.label}
          </Button>
          <p aria-live="polite" className="text-sm text-petroleo/80">
            {on ? words.on : words.off}
            {state.consentedAt
              ? ` ${fill(words.since, {
                  date: new Intl.DateTimeFormat(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: 'America/Mexico_City',
                  }).format(new Date(state.consentedAt)),
                })}`
              : ''}
          </p>
        </>
      )}
    </Card>
  );
}

/** Card 3: rectification, where each datum is corrected. */
function CorrectionCard({
  texts,
  area,
  onNavigate,
}: Readonly<{
  texts: Texts;
  area: string;
  onNavigate: (view: AccountView) => void;
}>) {
  const words = texts.correction;
  return (
    <Card title={words.title}>
      <p className="text-petroleo/80">{words.intro}</p>
      {(
        [
          ['profile', words.profile],
          ['fiscal', words.fiscal],
        ] as const
      ).map(([tab, label]) => {
        const target = { tab, orderNumber: null };
        return (
          <a
            key={tab}
            href={accountPath(area, target)}
            onClick={(event: MouseEvent<HTMLAnchorElement>) => {
              event.preventDefault();
              onNavigate(target);
            }}
            className={SECTION_LINK}
          >
            {label}
          </a>
        );
      })}
    </Card>
  );
}

/** The dialog that confirms the cancellation (T1.3b). */
function CancelDialog({
  messages,
  twoFactor,
  onCancelled,
  onClose,
}: Readonly<{
  messages: Messages['account'];
  /** Whether the account has a second factor to ask for. */
  twoFactor: boolean;
  onCancelled: () => void;
  onClose: () => void;
}>) {
  const texts = messages.privacy;
  const words = texts.cancel;
  const base = useId();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const ready =
    password !== '' &&
    phrase === CANCELLATION_PHRASE &&
    (!twoFactor || /^(?:\d{6}|\d{8})$/.test(code));

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNote({ tone: 'pending', text: words.workingNotice });
    const result = await cancelAccount({
      currentPassword: password,
      ...(twoFactor ? { totpCode: code } : {}),
      confirmationPhrase: phrase,
    });
    if (result.ok) {
      onCancelled();
      return;
    }
    setBusy(false);
    setNote({ tone: 'error', text: failureText(texts, result.reason) });
  }

  return (
    <Modal title={words.dialogTitle} onClose={onClose}>
      <p>{words.deleted}</p>
      <p>{words.kept}</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <NoticeSlot
          notice={note}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
        />
        <PasswordField
          id={`${base}-password`}
          label={words.password}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          toggle={{ show: words.showPassword, hide: words.hidePassword }}
          hint={messages.password.fields.current}
          exampleLabel={messages.exampleLabel}
        />
        {twoFactor && (
          <TextField
            id={`${base}-code`}
            label={words.code}
            {...words.fields.code}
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
        <TextField
          id={`${base}-phrase`}
          label={words.phrase}
          {...words.fields.phrase}
          exampleLabel={messages.exampleLabel}
          input={{
            value: phrase,
            onChange: (event) => setPhrase(event.target.value),
            autoComplete: 'off',
            autoCapitalize: 'characters',
            maxLength: 40,
          }}
        />
        <div className="flex flex-wrap gap-3">
          <Button
            icon={UserX}
            type="submit"
            disabled={busy || !ready}
            variant="danger"
          >
            {busy ? texts.working : words.confirm}
          </Button>
          <Button
            icon={X}
            type="button"
            onClick={onClose}
            variant="link"
            className="self-start"
          >
            {words.keep}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Card 4: the cancellation of the account; staff are not cancelled here. */
function CancelCard({
  messages,
  onCancelled,
}: Readonly<{ messages: Messages['account']; onCancelled: () => void }>) {
  const texts = messages.privacy;
  const words = texts.cancel;
  const [open, setOpen] = useState(false);
  const [factor, setFactor] = useState<{
    enabled: boolean;
    mandatory: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void readTwoFactor().then((result) => {
      if (result.ok) setFactor(result.data);
      else setError(texts.errors.unknown);
    });
  }, [texts]);

  let action = <output className="block">{texts.loading}</output>;
  if (factor?.mandatory) action = <p>{words.staff}</p>;
  else if (factor) {
    action = (
      <Button
        icon={UserX}
        type="button"
        onClick={() => setOpen(true)}
        variant="danger"
        className="self-start"
      >
        {words.open}
      </Button>
    );
  }

  return (
    <Card title={words.title}>
      <p className="text-petroleo/80">{words.intro}</p>
      <p className="text-petroleo/80">{words.kept}</p>
      <FormAlert text={error} />
      {error === null && action}
      {open && factor && (
        <CancelDialog
          messages={messages}
          twoFactor={factor.enabled}
          onCancelled={onCancelled}
          onClose={() => setOpen(false)}
        />
      )}
    </Card>
  );
}

/**
 * «Privacidad» of the account area (FC 080 F3, T0.5): the copy of one's data, the consent to
 * marketing mail, where to correct a datum and the cancellation of the account. Once cancelled,
 * the page says so and only offers the way back to the store; who was signed in is forgotten on
 * leaving that message, because forgetting it at once would swap the area for the sign-in form
 * before the person read anything.
 *
 * @param messages - `account` texts.
 * @param locale - Language of the page.
 * @param area - The account area's own path.
 * @param onNavigate - Opens another view of the area without reloading.
 */
export function AccountPrivacy({
  messages,
  locale,
  area,
  onNavigate,
}: Readonly<{
  messages: Messages['account'];
  locale: Locale;
  area: string;
  onNavigate: (view: AccountView) => void;
}>) {
  const texts = messages.privacy;
  const [cancelled, setCancelled] = useState(false);
  const [doneShown, setDoneShown] = useState(true);

  // Leaving the message by any way inside the page also forgets who was signed in.
  useEffect(() => (cancelled ? forgetSession : undefined), [cancelled]);

  if (cancelled) {
    return (
      <Card title={texts.cancel.doneTitle}>
        {doneShown && (
          <ActionNotice
            tone="success"
            message={texts.cancel.done}
            dismissLabel={texts.dismiss}
            onDismiss={() => setDoneShown(false)}
            autoDismissMs={null}
          />
        )}
        <Button
          icon={House}
          type="button"
          onClick={() => {
            forgetSession();
            globalThis.location.assign(locale === 'en' ? '/en/' : '/');
          }}
          variant="primary"
          className="self-start"
        >
          {texts.cancel.home}
        </Button>
      </Card>
    );
  }

  return (
    <div className="flex min-w-0 max-w-2xl flex-col gap-6">
      <CopyCard texts={texts} />
      <ConsentCard texts={texts} locale={locale} />
      <CorrectionCard texts={texts} area={area} onNavigate={onNavigate} />
      <CancelCard messages={messages} onCancelled={() => setCancelled(true)} />
    </div>
  );
}
