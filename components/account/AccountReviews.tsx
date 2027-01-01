'use client';

import { PenLine, Pencil, RotateCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { fetchLiveProduct } from '@/lib/catalog/livePrice';
import {
  type EligibleLine,
  listOwnReviews,
  type OwnReview,
} from '@/lib/api/reviewsClient';
import { fill } from '@/lib/catalog/format';
import { pathOfProduct } from '@/lib/routes';
import { NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { AdminReviewsConsole } from './AdminReviewsConsole';
import { OrderReviewForm, type ReviewTarget } from './OrderReviewForm';
import { WithThumb } from '../catalog/ProductThumb';
import { Button } from '../ui/Button';

/** What the page holds of the account's reviews. */
interface Loaded {
  items: OwnReview[];
  eligible: EligibleLine[];
  /** The name and the page of each product, by slug, as the catalog sells it today. */
  products: Record<string, { name: string; path: string }>;
}

/** Where the page stands. */
type Phase = 'loading' | 'failed' | 'ready';

/** Props of {@link AccountReviews}. */
interface AccountReviewsProps {
  /** `account.reviews` texts. */
  texts: Messages['account']['reviews'];
  /** The word that introduces the example of a field. */
  exampleLabel: string;
  /** Language of the page. */
  locale: Locale;
  /** Whether the account holds `reviews:moderate`, which adds the queue. */
  canModerate: boolean;
}

/**
 * The name and the page of each slug, asking the live catalog once per product: a variant opens the
 * page of its family with it chosen (FC 148).
 */
async function productsOf(
  slugs: string[],
  locale: Locale
): Promise<Loaded['products']> {
  const unique = [...new Set(slugs)];
  const found = await Promise.all(
    unique.map(
      async (slug) => [slug, await fetchLiveProduct(slug, locale)] as const
    )
  );
  return Object.fromEntries(
    found.map(([slug, live]) => [
      slug,
      {
        name: live?.name ?? slug,
        path: pathOfProduct(
          { slug, sku: live?.sku ?? '', familySlug: live?.family?.slug },
          locale
        ),
      },
    ])
  );
}

/** A date in the page's language, in the shop's time zone. */
function dayIn(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeZone: 'America/Mexico_City',
  }).format(new Date(iso));
}

/** Whether the author may still edit a review: not hidden and inside its 30 days. */
function editable(review: OwnReview): boolean {
  return (
    review.status !== 'HIDDEN' &&
    Date.now() < new Date(review.editableUntil).getTime()
  );
}

/**
 * «Mis reseñas» of the account area (FC 094 F2): the order lines the account may review now, each
 * opening the form, and the reviews it wrote, with where each stands (waiting, published,
 * rejected with its reason, hidden) and the edit while the 30 days last. An account with
 * `reviews:moderate` also gets the moderation queue below.
 */
export function AccountReviews({
  texts,
  exampleLabel,
  locale,
  canModerate,
}: Readonly<AccountReviewsProps>) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [loaded, setLoaded] = useState<Loaded>({
    items: [],
    eligible: [],
    products: {},
  });
  const [open, setOpen] = useState<{
    key: string;
    target: ReviewTarget;
  } | null>(null);
  const [saved, setSaved] = useState<NoticeState>(null);

  const load = useCallback(async () => {
    const answer = await listOwnReviews();
    if (!answer.ok) {
      setPhase('failed');
      return;
    }
    const { items, eligible } = answer.data;
    const products = await productsOf(
      [...items, ...eligible].map(({ slug }) => slug),
      locale
    );
    setLoaded({ items, eligible, products });
    setPhase('ready');
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  /** The form is closed and the page says, naming the product, where its review went. */
  const done = (kind: ReviewTarget['kind'], product: string) => {
    setOpen(null);
    const text = kind === 'edit' ? texts.form.savedEdit : texts.form.savedNew;
    setSaved({ tone: 'success', text: fill(text, { product }) });
    void load();
  };

  // Every slug of both lists was resolved by `productsOf`, which falls back to the slug itself.
  const nameOf = (slug: string) => loaded.products[slug].name;
  const form = (key: string, target: ReviewTarget, slug: string) => (
    <OrderReviewForm
      texts={texts}
      exampleLabel={exampleLabel}
      locale={locale}
      target={target}
      productName={nameOf(slug)}
      onSaved={(kind) => done(kind, nameOf(slug))}
      onCancel={() => setOpen(null)}
      key={key}
    />
  );

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="my-reviews" className="flex flex-col gap-4">
        <h2 id="my-reviews" className="text-xl font-semibold">
          {texts.title}
        </h2>
        <p>{texts.intro}</p>
        <NoticeSlot
          notice={saved}
          dismissLabel={texts.dismiss}
          onDismiss={() => setSaved(null)}
        />
        {phase === 'loading' && <output>{texts.loading}</output>}
        {phase === 'failed' && (
          <p role="alert">
            {texts.error}{' '}
            <Button
              icon={RotateCw}
              type="button"
              onClick={() => {
                setPhase('loading');
                void load();
              }}
              variant="link"
            >
              {texts.retry}
            </Button>
          </p>
        )}
        {phase === 'ready' && (
          <>
            <h3 className="text-lg font-semibold">{texts.toReviewTitle}</h3>
            {loaded.eligible.length === 0 && <p>{texts.toReviewEmpty}</p>}
            <ul className="flex flex-col gap-3">
              {loaded.eligible.map((line) => {
                const key = `new-${line.orderItemId}`;
                const target: ReviewTarget = {
                  kind: 'create',
                  orderItemId: line.orderItemId,
                };
                return (
                  <li key={key} className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-petroleo/15 bg-white/60 p-4">
                      <WithThumb slug={line.slug} size="md">
                        <span className="flex flex-col">
                          <Link
                            href={loaded.products[line.slug].path}
                            className="font-semibold underline-offset-4 hover:underline"
                          >
                            {nameOf(line.slug)}
                          </Link>
                          <span className="text-sm text-petroleo/80">
                            {fill(texts.order, { order: line.orderNumber })}
                          </span>
                        </span>
                      </WithThumb>
                      <Button
                        icon={PenLine}
                        type="button"
                        onClick={() => setOpen({ key, target })}
                        variant="secondary"
                      >
                        {texts.write}
                      </Button>
                    </div>
                    {open?.key === key && form(key, target, line.slug)}
                  </li>
                );
              })}
            </ul>
            <h3 className="text-lg font-semibold">{texts.yoursTitle}</h3>
            {loaded.items.length === 0 && <p>{texts.yoursEmpty}</p>}
            <ul className="flex flex-col gap-3">
              {loaded.items.map((review) => {
                const key = `edit-${review.id}`;
                const target: ReviewTarget = { kind: 'edit', review };
                return (
                  <li key={key} className="flex flex-col gap-3">
                    <div className="flex flex-col gap-2 rounded-xl border border-petroleo/15 bg-white/60 p-4">
                      <p className="text-sm text-petroleo/80">
                        <WithThumb slug={review.slug}>
                          {nameOf(review.slug)} ·{' '}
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
                          {texts.reasonLead}{' '}
                          {texts.reasons[review.rejectionCode]}
                        </p>
                      )}
                      {editable(review) ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <Button
                            icon={Pencil}
                            type="button"
                            onClick={() => setOpen({ key, target })}
                            variant="secondary"
                          >
                            {texts.edit}
                          </Button>
                          <span className="text-sm">
                            {fill(texts.editableUntil, {
                              date: dayIn(review.editableUntil, locale),
                            })}
                          </span>
                        </div>
                      ) : (
                        <p className="text-sm">{texts.editClosed}</p>
                      )}
                    </div>
                    {open?.key === key && form(key, target, review.slug)}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
      {canModerate && (
        <AdminReviewsConsole
          texts={texts}
          exampleLabel={exampleLabel}
          locale={locale}
        />
      )}
    </div>
  );
}
