'use client';

import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronUp,
  Combine,
  Pencil,
} from 'lucide-react';
import { useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  type AdminFamily,
  type CatalogRefusal,
  type FamilyPage,
  type RetireCounts,
  updateFamily,
  updateProduct,
} from '@/lib/api/catalogAdminClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { WithThumb } from '../../catalog/ProductThumb';
import type { NoticeState } from '../../ui/ActionNotice';
import { Button } from '../../ui/Button';
import { CursorPager, type useCursorStack } from '../../ui/CursorPager';
import { DataTable } from '../../ui/DataTable';
import { type CatalogTexts, familyFailureText } from './catalogTexts';
import { RetireConfirm } from './RetireConfirm';

/** One variant of a family. */
type FamilyVariant = AdminFamily['variants'][number];

/** What is retired or brought back: a whole family, or one of its variants. */
type Target = { family: AdminFamily } | { variant: FamilyVariant };

/** What the notices call it, and whether it is active. */
const targetFacts = (target: Target) =>
  'family' in target
    ? { name: target.family.nameEs, isActive: target.family.isActive }
    : { name: target.variant.nameEs, isActive: target.variant.isActive };

/** The sum of one figure of some variants. */
const unitsOf = (
  variants: readonly FamilyVariant[],
  figure: 'stock' | 'reservedStock'
) => variants.reduce((sum, one) => sum + one[figure], 0);

/** The price of a family: the lowest of its active variants, or of all when none is. */
function priceOf(
  { variants }: AdminFamily,
  from: string,
  locale: Locale
): string {
  const active = variants.filter((one) => one.isActive);
  const prices = (active.length > 0 ? active : variants).map(
    (one) => one.priceMxnCents
  );
  const lowest = formatMoney(Math.min(...prices), 'MXN', locale);
  return new Set(prices).size === 1 ? lowest : fill(from, { price: lowest });
}

/**
 * The families of the catalog (FC 148 F3): one row each, with its lowest price and all its units,
 * which opens to show its variants. Nothing is deleted: a family or a variant is retired, and when
 * someone still counts on its units the API says how many, to be accepted first (T1.4).
 *
 * @param texts - `account.catalog` texts.
 * @param locale - Language of the page, for the prices.
 * @param pager - The words of «Anterior» and «Siguiente» (`account.cursorPager`).
 * @param page - The families to show.
 * @param stack - Where the list stands.
 * @param ready - Whether the actions may run (FC 117 T1.3).
 * @param busy - Whether the list is being read again.
 * @param onBusy - Called when a change starts and when it ends.
 * @param onNote - Says how a change went.
 * @param onSaved - Called after each change the API saved.
 * @param onEdit - Opens the form of a family.
 * @param onJoin - Opens the form that joins loose products to a family.
 */
export function FamiliesTable({
  texts,
  locale,
  pager,
  page,
  stack,
  ready,
  busy,
  onBusy,
  onNote,
  onSaved,
  onEdit,
  onJoin,
}: Readonly<{
  texts: CatalogTexts;
  locale: Locale;
  pager: Messages['account']['cursorPager'];
  page: FamilyPage;
  stack: ReturnType<typeof useCursorStack>;
  ready: boolean;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onNote: (note: NoticeState) => void;
  onSaved: () => Promise<void>;
  onEdit: (family: AdminFamily) => void;
  onJoin: (family: AdminFamily) => void;
}>) {
  const t = texts.families;
  const p = texts.products;
  const [open, setOpen] = useState<readonly number[]>([]);
  const [asked, setAsked] = useState<{
    target: Target;
    counts: RetireCounts;
  } | null>(null);

  /** What was saved, in words. */
  function doneText(target: Target): string {
    if ('family' in target) {
      const { nameEs: name, isActive } = target.family;
      return fill(isActive ? t.retiredDone : t.reactivatedDone, { name });
    }
    const { sku, isActive } = target.variant;
    return fill(isActive ? p.retiredDone : p.reactivatedDone, { sku });
  }

  /** Asks about the units someone counts on, or says why it could not be done. */
  function refused(target: Target, refusal: CatalogRefusal) {
    const { counts } = refusal;
    onNote(
      counts ? null : { tone: 'error', text: familyFailureText(texts, refusal) }
    );
    if (counts) setAsked({ target, counts });
  }

  /** Retires or brings back; the units someone counts on are asked about before. */
  async function toggle(target: Target, confirmRetire?: RetireCounts) {
    const { name, isActive } = targetFacts(target);
    const patch = {
      isActive: !isActive,
      ...(confirmRetire && { confirmRetire }),
    };
    onBusy(true);
    onNote({ tone: 'pending', text: fill(t.saving, { name }) });
    const result: { ok: true } | CatalogRefusal =
      'family' in target
        ? await updateFamily(target.family.id, patch)
        : await updateProduct(target.variant.id, patch);
    onBusy(false);
    if (result.ok) {
      setAsked(null);
      onNote({ tone: 'success', text: doneText(target) });
      await onSaved();
    } else refused(target, result);
  }

  const off = !ready || asked !== null;
  const toggleButton = (target: Target) => {
    const { name, isActive } = targetFacts(target);
    const word = isActive ? p.retire : p.reactivate;
    return (
      <Button
        icon={isActive ? Archive : ArchiveRestore}
        disabled={off}
        aria-label={`${word}: ${name}`}
        onClick={() => void toggle(target)}
        variant="link"
      >
        {word}
      </Button>
    );
  };
  const stockOf = (variants: readonly FamilyVariant[]) => {
    const reserved = unitsOf(variants, 'reservedStock');
    return (
      <>
        {unitsOf(variants, 'stock')}
        {reserved > 0 && ` · ${fill(p.reserved, { n: String(reserved) })}`}
      </>
    );
  };
  const stateOf = (isActive: boolean) => (isActive ? p.active : p.retired);

  const rowsOf = (family: AdminFamily) => {
    const wide = open.includes(family.id);
    const { variants, nameEs: name } = family;
    const word = wide ? t.hide : t.show;
    const row = {
      key: `family-${family.id}`,
      cells: [
        <WithThumb key="name" sku={variants[0].sku} size="md">
          <strong>{name}</strong>
        </WithThumb>,
        variants.length === 1
          ? t.combinationOne
          : fill(t.combinations, { n: String(variants.length) }),
        priceOf(family, t.from, locale),
        stockOf(variants),
        stateOf(family.isActive),
        <span key="actions" className="flex flex-wrap gap-3">
          <Button
            icon={wide ? ChevronUp : ChevronDown}
            aria-expanded={wide}
            aria-label={`${word}: ${name}`}
            onClick={() =>
              setOpen(
                wide
                  ? open.filter((id) => id !== family.id)
                  : [...open, family.id]
              )
            }
            variant="link"
          >
            {word}
          </Button>
          <Button
            icon={Pencil}
            disabled={off}
            aria-label={`${p.edit}: ${name}`}
            onClick={() => onEdit(family)}
            variant="link"
          >
            {p.edit}
          </Button>
          {family.isActive && (
            <Button
              icon={Combine}
              disabled={off}
              aria-label={`${t.merge.into}: ${name}`}
              onClick={() => onJoin(family)}
              variant="link"
            >
              {t.merge.into}
            </Button>
          )}
          {toggleButton({ family })}
        </span>,
      ],
    };
    if (!wide) return [row];
    return [
      row,
      ...variants.map((variant) => ({
        key: `variant-${variant.id}`,
        cells: [
          <WithThumb key="name" sku={variant.sku} size="md">
            {variant.nameEs}
          </WithThumb>,
          <span key="sku" className="font-mono">
            {variant.sku}
          </span>,
          formatMoney(variant.priceMxnCents, 'MXN', locale),
          stockOf([variant]),
          stateOf(variant.isActive),
          toggleButton({ variant }),
        ],
      })),
    ];
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t.heading}</h2>
      {asked && (
        <RetireConfirm
          // New counts are a new question: the box starts unchecked.
          key={JSON.stringify(asked.counts)}
          texts={texts}
          name={targetFacts(asked.target).name}
          counts={asked.counts}
          busy={!ready}
          onConfirm={() => void toggle(asked.target, asked.counts)}
          onCancel={() => setAsked(null)}
        />
      )}
      <DataTable
        stackBelow="lg"
        caption={t.caption}
        busy={busy}
        rowHeader
        columns={[
          p.name,
          p.sku,
          { label: p.price, align: 'end' },
          { label: p.stock, align: 'end' },
          p.status,
          p.actions,
        ]}
        rows={page.items.flatMap(rowsOf)}
      />
      <CursorPager
        texts={pager}
        stack={stack}
        nextCursor={page.nextCursor}
        truncated={page.truncated}
      />
    </section>
  );
}
