'use client';

import { Backpack, RotateCw, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { markEngagement } from '@/lib/account/engagementStore';
import {
  type EngagementList,
  listEngagement,
  removeEngagement,
} from '@/lib/api/engagementClient';
import { getCartStore } from '@/lib/cart/cartStore';
import { formatMoney } from '@/lib/catalog/format';
import { fetchLiveProduct, type LiveProduct } from '@/lib/catalog/livePrice';
import { pathOfProduct } from '@/lib/routes';
import { openCartPanel } from '../cart/useCart';
import { ProductThumb } from '../catalog/ProductThumb';
import { Button } from '../ui/Button';

/** What the page knows of one entry of a list: its slug and the product as it is sold today. */
interface Entry {
  slug: string;
  /** Null when the catalog no longer has the product. */
  live: LiveProduct | null;
}

/** The two lists, read and resolved against the live catalog. */
interface Lists {
  wishlist: Entry[];
  'stock-alerts': Entry[];
}

/** Where the page stands. */
type Phase = 'loading' | 'failed' | 'ready';

/** The box of a product, or of a family. */
const CARD = 'rounded-xl border border-petroleo/15 bg-white/60 p-4';

/** One list, with the product of each entry as the catalog has it now. */
async function resolved(
  list: EngagementList,
  locale: Locale
): Promise<Entry[] | null> {
  const answer = await listEngagement(list);
  if (!answer.ok) return null;
  return Promise.all(
    answer.data.items.map(async ({ slug }) => ({
      slug,
      live: await fetchLiveProduct(slug, locale),
    }))
  );
}

/** The entries of a list as it shows them: loose ones alone, those of one family together (FC 148). */
function groupsOf(
  entries: readonly Entry[]
): { slug: string; family: string | null; entries: Entry[] }[] {
  const groups = new Map<
    string,
    { slug: string; family: string | null; entries: Entry[] }
  >();
  for (const entry of entries) {
    const family = entry.live?.family;
    const slug = family?.slug ?? entry.slug;
    const group = groups.get(slug) ?? {
      slug,
      family: family?.name ?? null,
      entries: [],
    };
    group.entries.push(entry);
    groups.set(slug, group);
  }
  return [...groups.values()];
}

/** Props of {@link AccountWishlist}. */
interface AccountWishlistProps {
  /** `account.wishlist` texts. */
  texts: Messages['account']['wishlist'];
  /** Language of the page. */
  locale: Locale;
}

/**
 * «Lista de deseos» of the account area (FC 093 F2): the products the person saved, each with the
 * price and the availability in force today (LFPC Art. 7 Bis), to add to the pack or to remove; and
 * the back-in-stock alerts they wait for, each removable. The sizes and colors of one family go
 * together under its name, and each opens the family with it chosen (FC 148). Nothing here is the price of the day the
 * product was saved: the catalog is asked again every time the tab opens.
 */
export function AccountWishlist({
  texts,
  locale,
}: Readonly<AccountWishlistProps>) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [lists, setLists] = useState<Lists>({
    wishlist: [],
    'stock-alerts': [],
  });
  const [note, setNote] = useState<{ slug: string; text: string } | null>(null);

  const load = useCallback(async () => {
    setPhase('loading');
    const [saved, alerts] = await Promise.all([
      resolved('wishlist', locale),
      resolved('stock-alerts', locale),
    ]);
    if (saved === null || alerts === null) {
      setPhase('failed');
      return;
    }
    setLists({ wishlist: saved, 'stock-alerts': alerts });
    setPhase('ready');
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (list: EngagementList, slug: string) => {
    const result = await removeEngagement(list, slug);
    if (!result.ok) {
      setNote({ slug, text: texts.actionError });
      return;
    }
    markEngagement(list, slug, false);
    setNote(null);
    setLists((current) => ({
      ...current,
      [list]: current[list].filter((entry) => entry.slug !== slug),
    }));
  };

  const addToBag = (slug: string, sku: string) => {
    getCartStore().addItem(sku);
    openCartPanel();
    setNote({ slug, text: texts.addedToBag });
  };

  if (phase === 'loading') return <output>{texts.loading}</output>;
  if (phase === 'failed') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert">{texts.error}</p>
        <Button
          icon={RotateCw}
          type="button"
          onClick={() => void load()}
          variant="secondary"
        >
          {texts.retry}
        </Button>
      </div>
    );
  }

  const row = (
    list: EngagementList,
    removeLabel: string,
    { slug, live }: Entry
  ) => (
    <li
      key={slug}
      className={`flex flex-wrap items-center justify-between gap-3 ${live?.family ? '' : CARD}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <ProductThumb slug={slug} size="md" />
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            href={pathOfProduct(
              { slug, sku: live?.sku ?? '', familySlug: live?.family?.slug },
              locale
            )}
            className="font-semibold underline-offset-4 hover:underline"
          >
            {live?.family?.variant ?? live?.name ?? slug}
          </Link>
          {live === null ? (
            <p className="text-sm">{texts.unavailable}</p>
          ) : (
            <p className="text-sm">
              {formatMoney(live.shown.priceMxnCents, 'MXN', locale)} ·{' '}
              {texts.vatIncluded} ·{' '}
              {live.inStock ? texts.inStock : texts.outOfStock}
            </p>
          )}
          {note?.slug === slug && (
            <output className="text-sm">{note.text}</output>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {list === 'wishlist' && live?.inStock && (
          <Button
            icon={Backpack}
            type="button"
            onClick={() => addToBag(slug, live.sku)}
            variant="primary"
          >
            {texts.addToBag}
          </Button>
        )}
        <Button
          icon={Trash2}
          type="button"
          onClick={() => void remove(list, slug)}
          variant="secondary"
        >
          {removeLabel}
        </Button>
      </div>
    </li>
  );

  const section = (
    list: EngagementList,
    title: string,
    empty: string,
    removeLabel: string
  ) => (
    <section aria-labelledby={`wish-${list}`} className="flex flex-col gap-3">
      <h2 id={`wish-${list}`} className="text-xl font-semibold">
        {title}
      </h2>
      {lists[list].length === 0 && <p>{empty}</p>}
      <ul className="flex flex-col gap-3">
        {groupsOf(lists[list]).map((group) =>
          group.family === null ? (
            group.entries.map((entry) => row(list, removeLabel, entry))
          ) : (
            <li key={group.slug} className={CARD}>
              <h3 className="font-semibold">{group.family}</h3>
              <ul className="mt-3 flex flex-col gap-4">
                {group.entries.map((entry) => row(list, removeLabel, entry))}
              </ul>
            </li>
          )
        )}
      </ul>
    </section>
  );

  return (
    <div className="flex flex-col gap-8">
      <p>{texts.intro}</p>
      {section('wishlist', texts.savedTitle, texts.emptySaved, texts.remove)}
      {section(
        'stock-alerts',
        texts.alertsTitle,
        texts.emptyAlerts,
        texts.removeAlert
      )}
    </div>
  );
}
