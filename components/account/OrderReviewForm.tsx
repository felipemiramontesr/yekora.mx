'use client';

import Link from 'next/link';
import { type SubmitEvent, useId, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  createReview,
  editReview,
  type OwnReview,
  type ReviewsFailure,
} from '@/lib/api/reviewsClient';
import { fill } from '@/lib/catalog/format';
import { reviewPolicyPath } from '@/lib/routes';
import { NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';

/** `account.reviews` texts. */
type ReviewTexts = Messages['account']['reviews'];

/** The most characters the title and the opinion take (the same limits the API judges). */
const TITLE_MAX = 120;
const BODY_MAX = 2000;

/** The control of a select or a text area, like the text fields'. */
const CONTROL =
  'min-h-11 rounded-md border border-petroleo/30 bg-white px-3 aria-invalid:border-red-700';

/** What the form writes: a new review of an order line, or the edit of one the account has. */
export type ReviewTarget =
  { kind: 'create'; orderItemId: number } | { kind: 'edit'; review: OwnReview };

/** Props of {@link OrderReviewForm}. */
interface OrderReviewFormProps {
  /** `account.reviews` texts. */
  texts: ReviewTexts;
  /** The word that introduces the example of a field. */
  exampleLabel: string;
  /** Language of the page. */
  locale: Locale;
  /** What the form writes. */
  target: ReviewTarget;
  /** The name of the product being reviewed. */
  productName: string;
  /** Called after the API kept the review, so the page reads its lists again. */
  onSaved: (kind: ReviewTarget['kind']) => void;
  /** Called when the person closes the form without sending. */
  onCancel: () => void;
}

/** The message of a refusal: the form names each code; anything else is generic. */
function failureText(texts: ReviewTexts['form'], reason: ReviewsFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof ReviewTexts['form']['errors']]
    : texts.errors.unknown;
}

/**
 * The form of a review (FC 094 F2): stars, title and opinion, with the counters, to write one for
 * a delivered order line or to edit one the account has (which goes back to moderation). The API
 * judges everything (who may review, the text, the window of edition) and its refusal is the one
 * that counts; a new review also carries the anti-bot proof the client solves by itself.
 */
export function OrderReviewForm({
  texts,
  exampleLabel,
  locale,
  target,
  productName,
  onSaved,
  onCancel,
}: Readonly<OrderReviewFormProps>) {
  const base = useId();
  const own = target.kind === 'edit' ? target.review : null;
  const [rating, setRating] = useState(own === null ? '' : String(own.rating));
  const [title, setTitle] = useState(own?.title ?? '');
  const [body, setBody] = useState(own?.body ?? '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);
  const form = texts.form;

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const stars = Number(rating);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
      setNote({ tone: 'error', text: form.ratingRequired });
      return;
    }
    const draft = { rating: stars, title: title.trim(), body: body.trim() };
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(form.savingNotice, { product: productName }),
    });
    const result =
      target.kind === 'edit'
        ? await editReview(target.review.id, draft)
        : await createReview(target.orderItemId, draft);
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(form, result.reason) });
      return;
    }
    onSaved(target.kind);
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void send(event)}
      aria-label={`${texts.title}: ${productName}`}
      className="flex max-w-xl flex-col gap-4 rounded-xl border border-petroleo/15 bg-white/60 p-4"
    >
      <h3 className="text-lg font-semibold">{productName}</h3>
      <p className="text-sm text-petroleo/80">{form.plainHint}</p>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      <Field
        id={`${base}-rating`}
        label={form.ratingLabel}
        {...form.fields.rating}
        exampleLabel={exampleLabel}
      >
        {(control) => (
          <select
            {...control}
            className={CONTROL}
            value={rating}
            onChange={(event) => setRating(event.target.value)}
          >
            <option value="">{form.ratingPlaceholder}</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {fill(form.ratingOption, { n })}
              </option>
            ))}
          </select>
        )}
      </Field>
      <TextField
        id={`${base}-title`}
        label={form.titleLabel}
        {...form.fields.title}
        exampleLabel={exampleLabel}
        input={{
          maxLength: TITLE_MAX,
          autoComplete: 'off',
          value: title,
          onChange: (event) => setTitle(event.target.value),
        }}
      />
      <Field
        id={`${base}-body`}
        label={form.bodyLabel}
        {...form.fields.body}
        exampleLabel={exampleLabel}
      >
        {(control) => (
          <textarea
            {...control}
            className={`${CONTROL} py-2`}
            rows={5}
            maxLength={BODY_MAX}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
        )}
      </Field>
      <p className="text-sm text-petroleo/80">
        {fill(form.counter, { used: body.length, max: BODY_MAX })}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          className="tap-target rounded-lg bg-petroleo px-5 font-semibold text-marfil disabled:opacity-60"
        >
          {busy ? form.saving : form.submit}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="tap-target rounded-lg border border-petroleo/40 px-5 font-semibold"
        >
          {form.cancel}
        </button>
        <Link
          href={reviewPolicyPath(locale)}
          className="text-sm underline underline-offset-4"
        >
          {form.policyLink}
        </Link>
      </div>
    </form>
  );
}
