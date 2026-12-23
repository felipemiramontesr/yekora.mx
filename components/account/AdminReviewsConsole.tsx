'use client';

import {
  Ban,
  CheckCheck,
  ChevronDown,
  Gavel,
  RotateCw,
  SearchX,
  X,
} from 'lucide-react';
import {
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { MAX_BULK_APPROVE, REJECTION_CODES } from '@/lib/account/reviewTypes';
import {
  type AdminReview,
  bulkApproveReviews,
  listReviewQueue,
  moderateReview,
  type ModerationDecision,
  type ReviewsFailure,
} from '@/lib/api/reviewsClient';
import { fill } from '@/lib/catalog/format';
import { WithThumb } from '../catalog/ProductThumb';
import { NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { EmptyList, SearchBox, useServerSearch } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { Button } from '../ui/Button';

/** `account.reviews.moderation` texts. */
type ModerationTexts = Messages['account']['reviews']['moderation'];

/** The states of a review the queue can be filtered by. */
const STATUSES = ['PENDING', 'PUBLISHED', 'REJECTED', 'HIDDEN'] as const;

/** The control of a select or a text area, like the text fields'. */
const CONTROL =
  'min-h-11 rounded-md border border-petroleo/30 bg-white px-3 aria-invalid:border-red-700';

/** The actions each state offers, as the API's gate lets them through. */
const ACTIONS_OF: Record<
  AdminReview['status'],
  ModerationDecision['action'][]
> = {
  PENDING: ['APPROVE', 'REJECT'],
  PUBLISHED: ['HIDE'],
  REJECTED: [],
  HIDDEN: ['RESTORE'],
};

/** Where the list stands. */
type Phase = 'loading' | 'failed' | 'ready';

/** The message of a refusal: the console names each code; anything else is generic. */
function failureText(texts: ModerationTexts, reason: ReviewsFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof ModerationTexts['errors']]
    : texts.errors.unknown;
}

/** The label of an action. */
function actionLabel(
  texts: ModerationTexts,
  action: ModerationDecision['action']
) {
  const labels = {
    APPROVE: texts.approve,
    REJECT: texts.reject,
    HIDE: texts.hide,
    RESTORE: texts.restore,
  };
  return labels[action];
}

/**
 * What an action says once the API applied it, naming the review and its author. A change that
 * moves the stars of the store also says that they show once the catalog is published (FC 125).
 */
function doneText(
  texts: ModerationTexts,
  action: ModerationDecision['action'],
  review: AdminReview
) {
  const said = {
    APPROVE: texts.approved,
    REJECT: texts.rejected,
    HIDE: texts.hidden,
    RESTORE: texts.restored,
  };
  const done = fill(said[action], {
    title: review.title,
    author: review.displayName,
  });
  return action === 'REJECT' ? done : `${done} ${texts.publishReminder}`;
}

/** What a bulk approval says: how many were published, the ones left as they were, and the reminder. */
function bulkDoneText(
  texts: ModerationTexts,
  count: number,
  outcome: { approved: readonly number[]; skipped: readonly unknown[] }
) {
  return [
    fill(texts.bulkDone, { approved: outcome.approved.length, count }),
    outcome.skipped.length > 0
      ? fill(texts.bulkSkipped, { skipped: outcome.skipped.length })
      : '',
    outcome.approved.length > 0 ? texts.publishReminder : '',
  ]
    .filter((part) => part !== '')
    .join(' ');
}

/** Props of {@link AdminReviewsConsole}. */
interface AdminReviewsConsoleProps {
  /** `account.reviews` texts. */
  texts: Messages['account']['reviews'];
  /** The word that introduces the example of a field. */
  exampleLabel: string;
  /** Language of the page: the states and reasons are searched in it (FC 105 F2). */
  locale: Locale;
}

/**
 * The moderation of the reviews (FC 094 F2, `reviews:moderate`): the queue by state, oldest first,
 * where each review is approved, rejected with a reason of the closed catalog (a note only with
 * «Otro motivo»), hidden or restored. The stars never decide anything here: the policy is the
 * same for a one-star and a five-star review. The API judges each change and its refusal counts.
 * The search asks the API for the reviews that hold the words (FC 105 F2). The pending reviews of
 * the list can be ticked, up to 50, and approved in one request (FC 125 T2.5); a rejection stays
 * one by one, as it needs its reason.
 */
export function AdminReviewsConsole({
  texts,
  exampleLabel,
  locale,
}: Readonly<AdminReviewsConsoleProps>) {
  const base = useId();
  const t = texts.moderation;
  const [status, setStatus] = useState('PENDING');
  const [items, setItems] = useState<AdminReview[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [rejecting, setRejecting] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<NoticeState>(null);
  // FC 125: the pending reviews ticked for one approval, at most MAX_BULK_APPROVE.
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const { search, query } = useServerSearch(t.search, () => setMessage(null));

  const load = useCallback(
    async (state: string, words: string, after: string | null) => {
      setPhase('loading');
      if (after === null) setSelected(new Set());
      const answer = await listReviewQueue({
        ...(state === '' ? {} : { status: state }),
        q: words,
        lang: locale,
        ...(after === null ? {} : { cursor: after }),
      });
      if (!answer.ok) {
        setPhase('failed');
        return;
      }
      const { items: page, nextCursor, hasMore } = answer.data;
      setItems((current) => (after === null ? page : [...current, ...page]));
      setCursor(hasMore ? nextCursor : null);
      setPhase('ready');
    },
    [locale]
  );

  useEffect(() => {
    void load(status, query, null);
  }, [load, status, query]);

  /** Applies one decision; the row leaves a filtered list once it no longer belongs to it. */
  async function decide(review: AdminReview, decision: ModerationDecision) {
    setBusy(true);
    setMessage({
      tone: 'pending',
      text: fill(t.applyingNotice, {
        title: review.title,
        author: review.displayName,
      }),
    });
    const answer = await moderateReview(review.id, decision);
    setBusy(false);
    if (!answer.ok) {
      setMessage({ tone: 'error', text: failureText(t, answer.reason) });
      return;
    }
    setRejecting(null);
    setReason('');
    setNote('');
    setMessage({ tone: 'success', text: doneText(t, decision.action, review) });
    setItems((current) =>
      current.flatMap((row) => {
        if (row.id !== review.id) return [row];
        const moved = { ...row, status: answer.data.status };
        return status === '' || status === moved.status ? [moved] : [];
      })
    );
  }

  const pending = items.filter((review) => review.status === 'PENDING');
  const full = selected.size >= MAX_BULK_APPROVE;

  function toggle(id: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id) && next.size < MAX_BULK_APPROVE) next.add(id);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelected(
      new Set(
        checked
          ? pending.slice(0, MAX_BULK_APPROVE).map((review) => review.id)
          : []
      )
    );
  }

  /** Approves the ticked reviews in one request, then reads the queue again. */
  async function approveSelected() {
    const ids = [...selected];
    setBusy(true);
    setMessage({
      tone: 'pending',
      text: fill(t.bulkApplying, { count: ids.length }),
    });
    const answer = await bulkApproveReviews(ids);
    setBusy(false);
    if (!answer.ok) {
      setMessage({ tone: 'error', text: failureText(t, answer.reason) });
      return;
    }
    setMessage({
      tone: 'success',
      text: bulkDoneText(t, ids.length, answer.data),
    });
    await load(status, query, null);
  }

  function reject(event: SubmitEvent<HTMLFormElement>, review: AdminReview) {
    event.preventDefault();
    void decide(review, {
      action: 'REJECT',
      rejectionCode: reason,
      ...(note.trim() === '' ? {} : { rejectionReason: note.trim() }),
    });
  }

  return (
    <section aria-labelledby={`${base}-title`} className="flex flex-col gap-4">
      <h2 id={`${base}-title`} className="text-xl font-semibold">
        {t.title}
      </h2>
      <p>{t.intro}</p>
      <div className="max-w-xs">
        <Field
          id={`${base}-status`}
          label={t.filterLabel}
          {...t.fields.status}
          exampleLabel={exampleLabel}
        >
          {(control) => (
            <select
              {...control}
              className={CONTROL}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">{t.filterAll}</option>
              {STATUSES.map((name) => (
                <option key={name} value={name}>
                  {texts.statuses[name]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <SearchBox search={search} />
      <NoticeSlot
        notice={message}
        dismissLabel={t.dismiss}
        onDismiss={() => setMessage(null)}
      />
      {phase === 'loading' && <output>{t.loading}</output>}
      {phase === 'failed' && (
        <p role="alert">
          {t.error}{' '}
          <Button
            icon={RotateCw}
            type="button"
            onClick={() => void load(status, query, null)}
            variant="link"
          >
            {t.retry}
          </Button>
        </p>
      )}
      {phase === 'ready' && items.length === 0 && query === '' && (
        <EmptyList>
          <p>{t.empty}</p>
        </EmptyList>
      )}
      {phase === 'ready' && items.length === 0 && query !== '' && (
        <output className="flex items-center gap-2 text-petroleo/80">
          <SearchX aria-hidden="true" focusable="false" size={18} />
          {search.noMatches}
        </output>
      )}
      {pending.length > 0 && (
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5"
              checked={
                selected.size > 0 &&
                selected.size === Math.min(pending.length, MAX_BULK_APPROVE)
              }
              disabled={busy}
              onChange={(event) => toggleAll(event.target.checked)}
            />
            {fill(t.selectAll, { max: MAX_BULK_APPROVE })}
          </label>
          <Button
            icon={CheckCheck}
            type="button"
            disabled={busy || selected.size === 0}
            onClick={() => void approveSelected()}
          >
            {fill(t.bulkApprove, { count: selected.size })}
          </Button>
          {full && (
            <p className="text-sm">
              {fill(t.bulkLimit, { max: MAX_BULK_APPROVE })}
            </p>
          )}
        </div>
      )}
      <ul className="flex flex-col gap-4">
        {items.map((review) => (
          <li
            key={review.id}
            className="flex flex-col gap-2 rounded-xl border border-petroleo/15 bg-white/60 p-4"
          >
            {review.status === 'PENDING' && (
              <label className="flex min-h-11 items-center gap-2 self-start">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={selected.has(review.id)}
                  disabled={busy || (full && !selected.has(review.id))}
                  onChange={() => toggle(review.id)}
                />
                {fill(t.selectOne, {
                  title: review.title,
                  author: review.displayName,
                })}
              </label>
            )}
            <p className="text-sm text-petroleo/80">
              <WithThumb slug={review.slug}>
                {t.product}: {review.slug} · {t.author}: {review.displayName} ·{' '}
                {texts.statuses[review.status]}
              </WithThumb>
            </p>
            <p className="font-semibold">
              {'★'.repeat(review.rating)}
              {'☆'.repeat(5 - review.rating)} {review.title}
            </p>
            <p className="whitespace-pre-line">{review.body}</p>
            {review.rejectionCode && (
              <p className="text-sm">
                {texts.reasonLead} {texts.reasons[review.rejectionCode]}
                {review.rejectionReason ? ` — ${review.rejectionReason}` : ''}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {ACTIONS_OF[review.status].map((action) => (
                <Button
                  icon={Gavel}
                  key={action}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    action === 'REJECT'
                      ? setRejecting(review.id)
                      : void decide(review, { action })
                  }
                  variant="secondary"
                >
                  {actionLabel(t, action)}
                </Button>
              ))}
            </div>
            {rejecting === review.id && (
              <form
                noValidate
                onSubmit={(event) => reject(event, review)}
                aria-label={t.reject}
                className="flex max-w-xl flex-col gap-3"
              >
                <Field
                  id={`${base}-reason-${review.id}`}
                  label={t.reasonLabel}
                  {...t.fields.reason}
                  exampleLabel={exampleLabel}
                >
                  {(control) => (
                    <select
                      {...control}
                      className={CONTROL}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                    >
                      <option value="">{t.reasonPlaceholder}</option>
                      {REJECTION_CODES.map((code) => (
                        <option key={code} value={code}>
                          {texts.reasons[code]}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                {reason === 'OTHER' && (
                  <Field
                    id={`${base}-note-${review.id}`}
                    label={t.noteLabel}
                    {...t.fields.note}
                    exampleLabel={exampleLabel}
                  >
                    {(control) => (
                      <textarea
                        {...control}
                        className={`${CONTROL} py-2`}
                        rows={2}
                        maxLength={300}
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                      />
                    )}
                  </Field>
                )}
                <div className="flex gap-3">
                  <Button
                    icon={Ban}
                    type="submit"
                    disabled={busy}
                    variant="secondary"
                  >
                    {busy ? t.applying : t.confirmReject}
                  </Button>
                  <Button
                    icon={X}
                    type="button"
                    onClick={() => setRejecting(null)}
                    variant="secondary"
                  >
                    {t.cancel}
                  </Button>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
      {cursor !== null && phase === 'ready' && (
        <Button
          icon={ChevronDown}
          type="button"
          onClick={() => void load(status, query, cursor)}
          variant="secondary"
          className="self-start"
        >
          {t.more}
        </Button>
      )}
    </section>
  );
}
