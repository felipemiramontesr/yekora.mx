'use client';

import { useSearchParams } from 'next/navigation';
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import type { Family, Product } from '@/lib/api/catalogClient';
import { MEDIA_ORIGIN } from '@/lib/api/http';
import { isFamilyWishlistAllowed } from '@/lib/catalog/familyRules';
import {
  type Choice,
  choiceOf,
  chosenVariant,
  firstChoice,
  stateOfValue,
  withValue,
} from '@/lib/catalog/familySelection';
import { availabilityText, fill, formatMoney } from '@/lib/catalog/format';
import { familyOffer, liveOffer } from '@/lib/catalog/gridItem';
import type { Availability } from '@/lib/catalog/liveCatalog';
import type { ShownPrice } from '@/lib/catalog/livePrice';
import { productPath, variantPath } from '@/lib/routes';
import { BuyBox } from './LiveProductBuyBox';
import { ProductGallery } from './ProductGallery';
import { useLiveView } from './useLiveView';
import { WishlistButton } from './WishlistButton';

/** A variant as the page of its family needs it: nothing of it is a number of units. */
export interface PanelVariant {
  slug: string;
  sku: string;
  variantValues: NonNullable<Product['variantValues']>;
  shown: ShownPrice;
  availability: Availability;
  /** Which of the galleries of the family is its own. */
  gallery: number;
}

/** Props of {@link FamilyPanel}. */
interface FamilyPanelProps {
  /** The family: its address, its name and its axes. */
  family: Pick<Family, 'slug' | 'name' | 'axes'>;
  /** Its variants, one at least, as they were in the build. */
  variants: readonly PanelVariant[];
  /** The photos, one list per value of the visual axis, or only one. */
  galleries: readonly Product['images'][];
  /** Main discipline, for the pictogram of a family without photos. */
  discipline: string;
  /** Whether it accepts returns: the same in all its variants (FC 142). */
  allowsReturn: boolean;
  /** The note under the price. */
  note: string;
  /** Language of the page. */
  locale: Locale;
  /** `catalog` texts. */
  messages: Messages['catalog'];
  /** What the page says of the family besides, above the choice. */
  facts: ReactNode;
  /** The description, under the button. */
  children: ReactNode;
}

/**
 * Hands up the SKU the address carries, once it is known and whenever it changes (a mail, the wish
 * list, the search). It renders nothing, so the static page shows the family without a choice.
 */
function SkuOfAddress({ onSku }: Readonly<{ onSku: (sku: string) => void }>) {
  const sku = useSearchParams()?.get('sku') ?? '';
  useEffect(() => {
    if (sku !== '') onSku(sku);
  }, [sku, onSku]);
  return null;
}

/** Keeps the choice in the address, so it can be shared and survives a reload. */
function rememberInAddress(path: string): void {
  globalThis.history.replaceState(null, '', path);
}

/** The words that say what a value cannot give, or none when there is some of it. */
function wordsOfState(
  state: ReturnType<typeof stateOfValue>,
  texts: Messages['catalog']['product']
): string | null {
  if (state === 'available') return null;
  return state === 'soldOut' ? texts.outOfStock : texts.notMade;
}

/**
 * One axis of a family as a group of radio buttons, each a chip of 44 px at least: arrows move
 * through them and a reader says which is chosen and which is sold out. Disabled until React takes
 * over the page, so no choice made before is lost (FC 035).
 */
function AxisPicker({
  axis,
  variants,
  choice,
  photoOf,
  onPick,
  texts,
}: Readonly<{
  axis: Family['axes'][number];
  variants: readonly PanelVariant[];
  choice: Choice;
  /** The thumbnail of a value of the visual axis, if it has one. */
  photoOf: (valueCode: string) => string | null;
  onPick: (group: string, value: string) => void;
  texts: Messages['catalog']['product'];
}>) {
  const name = useId();
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);
  const { groupCode, groupName, values } = axis;
  const chosen = values.find(
    ({ valueCode }) => valueCode === choice[groupCode]
  );
  return (
    <fieldset disabled={!isMounted} className="mt-6 min-w-0">
      <legend className="font-semibold">
        {groupName}
        {chosen && <span className="font-normal">: {chosen.valueName}</span>}
      </legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {values.map(({ valueCode, valueName }) => {
          const words = wordsOfState(
            stateOfValue(variants, choice, groupCode, valueCode),
            texts
          );
          const photo = axis.isVisual ? photoOf(valueCode) : null;
          return (
            <label
              key={valueCode}
              className={`relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-1 text-petroleo has-[:checked]:border-petroleo has-[:checked]:bg-petroleo has-[:checked]:text-marfil has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ocre ${words === null ? 'border-petroleo/40 bg-white' : 'border-dashed border-petroleo/60 bg-white/60'}`}
            >
              <input
                type="radio"
                name={name}
                value={valueCode}
                checked={choice[groupCode] === valueCode}
                onChange={() => onPick(groupCode, valueCode)}
                className="sr-only"
              />
              {photo !== null && (
                <img
                  src={photo}
                  alt=""
                  width={40}
                  height={40}
                  loading="lazy"
                  decoding="async"
                  className="size-10 rounded object-cover"
                />
              )}
              <span className="flex flex-col items-center leading-tight">
                <span>{valueName}</span>
                {words !== null && <span className="text-xs">{words}</span>}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * The page of a family (FC 148 T2.3): its photos, the choice of size or color and what it takes to
 * buy the variant chosen. The static page carries every variant as it was in the build; once it
 * loads, the whole live catalog is asked once and each variant gets its price and availability of
 * now. Without a choice it shows the price of the family and neither the heart nor the button work
 * (T1.3): what is saved or bought is always one SKU.
 */
export function FamilyPanel({
  family,
  variants: built,
  galleries,
  discipline,
  allowsReturn,
  note,
  locale,
  messages,
  facts,
  children,
}: Readonly<FamilyPanelProps>) {
  const live = useLiveView();
  const variants = useMemo(
    () => built.map((variant) => ({ ...variant, ...liveOffer(variant, live) })),
    [built, live]
  );
  const { axes, name, slug } = family;
  const [choice, setChoice] = useState<Choice>(() => firstChoice(axes));
  const variant = chosenVariant(variants, axes, choice);
  // T1.5: missing from the whole live catalog, it was retired after the build.
  const isRetired =
    variant !== undefined &&
    live?.complete === true &&
    !live.entries.has(variant.slug);
  const texts = messages.product;

  const pickSku = useCallback(
    (sku: string) => {
      const asked = built.find((one) => one.sku === sku);
      if (asked !== undefined) setChoice(choiceOf(asked));
    },
    [built]
  );
  const pick = (group: string, value: string) => {
    const next = withValue(variants, axes, choice, group, value);
    setChoice(next);
    const made = chosenVariant(variants, axes, next);
    rememberInAddress(
      made === undefined
        ? productPath(slug, locale)
        : variantPath(slug, made.sku, locale)
    );
  };

  // The photos follow the visual axis as soon as it has a value; the first variant's until then.
  const visual = axes.find(({ isVisual }) => isVisual);
  const galleryOf = (value: string | undefined) =>
    (visual !== undefined && value !== undefined
      ? built.find(({ variantValues }) =>
          variantValues.some(
            ({ groupCode, valueCode }) =>
              groupCode === visual.groupCode && valueCode === value
          )
        )
      : undefined) ?? built[0];
  const gallery = galleryOf(visual && choice[visual.groupCode]).gallery;
  const photoOf = (value: string) => {
    const photo = galleries[galleryOf(value).gallery].at(0);
    return photo ? `${MEDIA_ORIGIN}${photo.thumbPath ?? photo.path}` : null;
  };

  const options = new Intl.ListFormat(locale).format(
    axes.map(({ groupName }) => groupName.toLocaleLowerCase(locale))
  );
  const offer = familyOffer(variant === undefined ? variants : [variant]);
  const canSave = isFamilyWishlistAllowed(
    true,
    variant !== undefined && !isRetired
  );
  const path =
    variant === undefined
      ? productPath(slug, locale)
      : variantPath(slug, variant.sku, locale);
  return (
    <div className="mt-6 grid gap-10 md:grid-cols-2">
      <Suspense fallback={null}>
        <SkuOfAddress onSku={pickSku} />
      </Suspense>
      {/* Its own gallery per color: another one starts at its first photo. */}
      <ProductGallery
        key={gallery}
        images={galleries[gallery]}
        discipline={discipline}
        name={name}
        texts={texts.gallery}
      />
      <div>
        <div className="flex items-start justify-between gap-4">
          <h1 className="text-3xl font-semibold md:text-4xl">{name}</h1>
          <WishlistButton
            key={variant?.sku}
            slug={variant?.slug ?? slug}
            productPath={path}
            locale={locale}
            texts={texts}
            waiting={
              canSave ? undefined : fill(texts.chooseToSave, { options })
            }
            className="shrink-0 border border-petroleo/30"
          />
        </div>
        {facts}
        {axes.map((axis) => (
          <AxisPicker
            key={axis.groupCode}
            axis={axis}
            variants={variants}
            choice={choice}
            photoOf={photoOf}
            onPick={pick}
            texts={texts}
          />
        ))}
        {/* Said aloud when the choice changes: the price sits after the chips. */}
        <p aria-live="polite" className="sr-only">
          {variant !== undefined &&
            `${variant.variantValues.map(({ valueName }) => valueName).join(', ')}: ${formatMoney(offer.shown.priceMxnCents, 'MXN', locale)}. ${availabilityText(texts, offer.availability)}`}
        </p>
        <BuyBox
          product={variant ?? null}
          productPath={path}
          offer={offer}
          isRetired={isRetired}
          allowsReturn={allowsReturn}
          chooseLabel={fill(texts.choose, { options })}
          note={note}
          locale={locale}
          messages={messages}
        />
        {children}
        {variant !== undefined && (
          <p className="mt-8 text-xs text-petroleo/80">
            {texts.sku}: {variant.sku}
          </p>
        )}
      </div>
    </div>
  );
}
