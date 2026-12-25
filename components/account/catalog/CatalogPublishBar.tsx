'use client';

import {
  CircleAlert,
  CircleCheck,
  Clock,
  LoaderCircle,
  type LucideIcon,
  Rocket,
} from 'lucide-react';
import type { Locale } from '@/app/i18n';
import type { PublishStatus } from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import { NoticeSlot } from '../../ui/ActionNotice';
import { Button } from '../../ui/Button';
import type { CatalogTexts } from './catalogTexts';
import type { Publication } from './usePublishStatus';

/** The words of the publication. */
type PublishTexts = CatalogTexts['publish'];

/** How many changes wait, in words: «1 cambio», «3 cambios». */
function pendingText(texts: PublishTexts, count: number): string {
  return count === 1
    ? texts.pendingOne
    : fill(texts.pendingMany, { n: String(count) });
}

/** When the store last went online: the hour, with its day unless it was today. */
function publishedText(
  texts: PublishTexts,
  publishedAt: string,
  locale: Locale
): string {
  const when = new Date(publishedAt);
  const today = when.toDateString() === new Date().toDateString();
  return fill(texts.publishedAt, {
    time: when.toLocaleString(locale, {
      ...(!today && { day: 'numeric', month: 'long' }),
      hour: '2-digit',
      minute: '2-digit',
    }),
  });
}

/** The headline of each state, and its pictogram. */
function headlineOf(
  texts: PublishTexts,
  status: PublishStatus,
  locale: Locale
): { Icon: LucideIcon; text: string; spin?: boolean } {
  if (status.state === 'publishing')
    return { Icon: LoaderCircle, text: texts.underWay, spin: true };
  if (status.state === 'failed')
    return { Icon: CircleAlert, text: texts.failed };
  if (status.state === 'pending')
    return { Icon: Clock, text: pendingText(texts, status.pendingCount) };
  if (status.state === 'unavailable')
    return { Icon: CircleAlert, text: texts.unavailable };
  return {
    Icon: CircleCheck,
    text:
      status.lastPublishedAt === null
        ? texts.upToDate
        : publishedText(texts, status.lastPublishedAt, locale),
  };
}

/** The sentences under the headline, only those the state calls for. */
function detailsOf(
  texts: PublishTexts,
  status: PublishStatus,
  justPublished: boolean,
  locale: Locale
): string[] {
  const { state, pendingCount, staleReminder, postPublishWarning } = status;
  const waiting = pendingCount > 0;
  const publishing = state === 'publishing';
  return [
    publishing && texts.underWayDetail,
    publishing && waiting && texts.savedMeanwhile,
    (state === 'failed' || state === 'unavailable') &&
      waiting &&
      pendingText(texts, pendingCount),
    state === 'pending' &&
      justPublished &&
      status.lastPublishedAt !== null &&
      publishedText(texts, status.lastPublishedAt, locale),
    // After a day it did not go out by itself: only the reminder is true then.
    state === 'pending' && !staleReminder && texts.pendingAuto,
    staleReminder && texts.stale,
    !publishing && waiting && texts.livePrices,
    !publishing && postPublishWarning && texts.checkFailed,
  ].filter((line) => line !== false);
}

/**
 * How the publication stands and the button that fits it (FC 116): shared by the bar over every
 * screen of the catalog and by «Publicar cambios». While one runs, or GitHub may still retry it,
 * there is no button, so nobody starts a second one over it.
 *
 * @param texts - `account.catalog` texts.
 * @param publication - The shared state.
 * @param status - What the server said.
 * @param locale - Language of the page, for the hour.
 */
export function PublishState({
  texts,
  publication,
  status,
  locale,
}: Readonly<{
  texts: CatalogTexts;
  publication: Publication;
  status: PublishStatus;
  locale: Locale;
}>) {
  const t = texts.publish;
  const { Icon, text, spin } = headlineOf(t, status, locale);
  const { busy, justPublished, note, clearNote, publish } = publication;
  const offered = status.state === 'pending' || status.state === 'failed';
  const ask = status.state === 'failed' ? t.again : t.now;
  const label = busy ? t.publishing : ask;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <output className="flex flex-1 items-start gap-3">
          <Icon
            aria-hidden="true"
            className={`mt-0.5 size-5 shrink-0 ${spin ? 'motion-safe:animate-spin' : ''}`}
          />
          <span className="flex flex-col gap-1">
            <span className="font-semibold">{text}</span>
            {detailsOf(t, status, justPublished, locale).map((line) => (
              <span key={line} className="text-sm">
                {line}
              </span>
            ))}
          </span>
        </output>
        {offered && (
          <Button
            icon={Rocket}
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void publish()}
          >
            {label}
          </Button>
        )}
      </div>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={clearNote}
      />
    </div>
  );
}

/**
 * The bar over every screen of the catalog (FC 116): it appears while something waits to be
 * published, while it is being published, when that failed, and once it went online. With nothing
 * to say it is not there.
 *
 * @param texts - `account.catalog` texts.
 * @param publication - The shared state.
 * @param locale - Language of the page, for the hour.
 */
export function CatalogPublishBar({
  texts,
  publication,
  locale,
}: Readonly<{
  texts: CatalogTexts;
  publication: Publication;
  locale: Locale;
}>) {
  const { status, justPublished } = publication;
  if (status === null || status.state === 'unavailable') return null;
  if (status.state === 'clean' && !justPublished && !status.postPublishWarning)
    return null;
  return (
    <section
      aria-label={texts.publish.barLabel}
      className="rounded-xl border border-ocre bg-marfil p-4 text-petroleo"
    >
      <PublishState
        texts={texts}
        publication={publication}
        status={status}
        locale={locale}
      />
    </section>
  );
}
