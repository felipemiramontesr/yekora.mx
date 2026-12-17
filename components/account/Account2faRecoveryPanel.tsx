'use client';

import { ShieldOff, X } from 'lucide-react';
import { type SubmitEvent, useId, useRef, useState } from 'react';
import { recoverCustomer2fa } from '@/lib/api/accountSecurityClient';
import { fill } from '@/lib/catalog/format';
import { NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import { Modal } from './sectionParts';
import { FIELD, type UsersTexts } from './usersShared';
import { Button } from '../ui/Button';

/** What the form holds. */
interface Values {
  targetEmail: string;
  reason: string;
  ownerTotpCode: string;
}

const EMPTY: Values = { targetEmail: '', reason: '', ownerTotpCode: '' };

/** The length the server takes of an e-mail and of a reason. */
const MAX = 255;

/** An address with one `@` and a dot after it; the API is the one that finds the account. */
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/**
 * Whether the reason may be kept in the audit log, the same rule the API applies (T2.3): ten
 * characters at least, no `@` and no run of seven digits (a phone or a card number).
 */
const acceptableReason = (reason: string) =>
  reason.length >= 10 && reason.length <= MAX && !/@|\d{7}/.test(reason);

/** The body as it is sent: the e-mail and the reason without outer spaces. */
const bodyOf = (values: Values): Values => ({
  targetEmail: values.targetEmail.trim(),
  reason: values.reason.trim(),
  ownerTotpCode: values.ownerTotpCode,
});

type RecoveryTexts = UsersTexts['recovery'];

/** The words of a refusal: the four codes by name, the limit and the network; the rest generic. */
function failureText(texts: RecoveryTexts, reason: string): string {
  if (reason === 'rate_limited') return texts.errors.rateLimit;
  if (reason === 'offline' || reason === 'timeout') return texts.errors.network;
  return reason in texts.errors
    ? texts.errors[reason as keyof RecoveryTexts['errors']]
    : texts.errors.generic;
}

/**
 * «Recuperar 2FA» of the panel of users (FC 083, K-94), only for the owner: the exact e-mail of a
 * customer, why, and the owner's own authenticator code; nothing is listed or searched. A second
 * step confirms it, because it cannot be undone.
 *
 * The idempotency key is kept only to send again exactly what got no answer (a lost connection),
 * so a recovery already applied answers its success again; any answer, or any edit, starts a new
 * request with a new key (T2.5).
 *
 * @param texts - `account.users` texts.
 */
export function Account2faRecoveryPanel({
  texts,
}: Readonly<{ texts: UsersTexts }>) {
  const words = texts.recovery;
  const base = useId();
  const [values, setValues] = useState<Values>(EMPTY);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const unanswered = useRef<string | null>(null);
  const closeNote = () => setNote(null);

  const body = bodyOf(values);
  const ready =
    body.targetEmail.length <= MAX &&
    EMAIL.test(body.targetEmail) &&
    acceptableReason(body.reason) &&
    /^\d{6}$/.test(body.ownerTotpCode);

  const change = (field: keyof Values) => (value: string) => {
    unanswered.current = null;
    setValues((current) => ({ ...current, [field]: value }));
  };

  function ask(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setNote(null);
    setConfirming(true);
  }

  async function recover() {
    const email = body.targetEmail;
    setSubmitting(true);
    setNote({ tone: 'pending', text: fill(words.workingNotice, { email }) });
    const key = unanswered.current ?? crypto.randomUUID();
    const result = await recoverCustomer2fa(body, key);
    setSubmitting(false);
    setConfirming(false);
    const lost =
      !result.ok &&
      (result.reason === 'offline' || result.reason === 'timeout');
    unanswered.current = lost ? key : null;
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(words, result.reason) });
      return;
    }
    setValues(EMPTY);
    setNote({ tone: 'success', text: fill(words.success, { email }) });
  }

  const input = (field: keyof Values) => ({
    value: values[field],
    onChange: (event: { target: { value: string } }) =>
      change(field)(event.target.value),
    className: FIELD,
    required: true,
  });

  return (
    <section className="flex max-w-md flex-col gap-4">
      <h2 className="text-lg font-semibold">{words.title}</h2>
      <p className="text-petroleo/80">{words.description}</p>
      {/* While the dialog is open the notice lives inside it, where the owner is looking. */}
      {!confirming && (
        <NoticeSlot
          notice={note}
          dismissLabel={texts.dismiss}
          onDismiss={closeNote}
        />
      )}
      <form noValidate onSubmit={ask} className="flex flex-col gap-4">
        <Field
          id={`${base}-email`}
          label={words.fields.email}
          description={words.fields.emailHelp}
          example={words.fields.emailExample}
          exampleLabel={texts.exampleLabel}
        >
          {(control) => (
            <input
              {...control}
              {...input('targetEmail')}
              type="email"
              autoComplete="off"
              maxLength={MAX}
            />
          )}
        </Field>
        <Field
          id={`${base}-reason`}
          label={words.fields.reason}
          description={words.fields.reasonHelp}
          example={words.fields.reasonExample}
          exampleLabel={texts.exampleLabel}
        >
          {(control) => (
            <input {...control} {...input('reason')} maxLength={MAX} />
          )}
        </Field>
        <Field
          id={`${base}-code`}
          label={words.fields.ownerCode}
          description={words.fields.ownerCodeHelp}
          example={words.fields.ownerCodeExample}
          exampleLabel={texts.exampleLabel}
        >
          {(control) => (
            <input
              {...control}
              {...input('ownerTotpCode')}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
            />
          )}
        </Field>
        <Button
          icon={ShieldOff}
          type="submit"
          disabled={!ready}
          variant="primary"
          className="self-start"
        >
          {words.submit}
        </Button>
      </form>
      {confirming && (
        <Modal
          title={words.confirm.title}
          onClose={() => setConfirming(false)}
          keep={submitting}
        >
          <p>{words.confirm.message}</p>
          <p className="font-semibold">{body.targetEmail}</p>
          <NoticeSlot
            notice={note}
            dismissLabel={texts.dismiss}
            onDismiss={closeNote}
          />
          <div className="flex flex-wrap gap-3">
            <Button
              icon={ShieldOff}
              type="button"
              disabled={submitting}
              aria-busy={submitting}
              onClick={() => void recover()}
              variant="danger"
            >
              {submitting ? words.submitting : words.confirm.accept}
            </Button>
            <Button
              icon={X}
              type="button"
              disabled={submitting}
              onClick={() => setConfirming(false)}
              variant="link"
              className="self-start"
            >
              {words.confirm.cancel}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
