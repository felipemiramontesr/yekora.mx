'use client';

import { ArrowLeft, Combine } from 'lucide-react';
import { type SubmitEvent, useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  type AdminFamily,
  type AdminProduct,
  listProducts,
  mergeIntoFamily,
  type ProductPage,
} from '@/lib/api/catalogAdminClient';
import {
  axesOfProducts,
  describedApart,
  type DraftAxis,
  galleryKeysOf,
  proposedGalleries,
  redirectsOf,
  sameCombination,
} from '@/lib/catalog/familyDraft';
import { fill, formatMoney } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { Button } from '../../ui/Button';
import { CursorPager, useCursorStack } from '../../ui/CursorPager';
import { DataTable, useServerSearch } from '../../ui/DataTable';
import {
  type CatalogTexts,
  catalogFailureText,
  familyFailureText,
} from './catalogTexts';
import {
  type Galleries,
  galleriesOf,
  GalleryPicker,
  MissingList,
  photosMissing,
  SharedFields,
  sharedMissing,
  SharedProperties,
  sharedRequestOf,
  useShared,
  visualAxisOf,
  VisualSelect,
} from './FamilyForm';
import { type Options, SlugField, useCatalogOptions } from './ProductFields';

/** The products without a family, to check the ones to join; what is checked stays across pages. */
function ProductPicker({
  texts,
  locale,
  pager,
  picked,
  onNote,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  locale: Locale;
  pager: Messages['account']['cursorPager'];
  picked: readonly AdminProduct[];
  onNote: (note: NoticeState) => void;
  onChange: (next: AdminProduct[]) => void;
}>) {
  const t = texts.families.merge;
  const p = texts.products;
  const stack = useCursorStack();
  const { search, query } = useServerSearch(p.search, stack.reset);
  const [page, setPage] = useState<ProductPage | null>(null);
  const { cursor } = stack;
  useEffect(() => {
    let current = true;
    void listProducts({ cursor, q: query, lang: locale, loose: true }).then(
      (result) => {
        if (!current) return;
        if (result.ok) setPage(result.data);
        else
          onNote({
            tone: 'error',
            text: catalogFailureText(texts, result.reason),
          });
      }
    );
    return () => {
      current = false;
    };
  }, [cursor, query, locale, texts, onNote]);

  if (page === null) return <output className="block">{texts.loading}</output>;
  const isPicked = ({ id }: AdminProduct) =>
    picked.some((one) => one.id === id);
  return (
    <>
      <DataTable
        caption={t.caption}
        search={search}
        empty={<p>{t.none}</p>}
        columns={[t.pick, p.name, p.sku, { label: p.price, align: 'end' }]}
        rows={page.items.map((product) => ({
          key: product.id,
          cells: [
            <label
              key="pick"
              className="inline-flex min-h-11 min-w-11 items-center"
            >
              <input
                type="checkbox"
                aria-label={`${t.pick}: ${product.nameEs}`}
                checked={isPicked(product)}
                onChange={() =>
                  onChange(
                    isPicked(product)
                      ? picked.filter((one) => one.id !== product.id)
                      : [...picked, product]
                  )
                }
                className="size-6"
              />
            </label>,
            product.nameEs,
            <span key="sku" className="font-mono">
              {product.sku}
            </span>,
            formatMoney(product.priceMxnCents, 'MXN', locale),
          ],
        }))}
      />
      <CursorPager
        texts={pager}
        stack={stack}
        nextCursor={page.nextCursor}
        truncated={page.truncated}
      />
      <p aria-live="polite">
        {picked.length > 0 &&
          fill(t.chosen, {
            names: picked.map(({ nameEs }) => nameEs).join(' · '),
          })}
      </p>
    </>
  );
}

/** Why the products checked cannot be joined at all, before asking for anything else. */
function pickProblem(
  texts: CatalogTexts,
  picked: readonly AdminProduct[],
  family: AdminFamily | null
): string | null {
  const { need } = texts.families.merge;
  if (picked.length === 0) return need.products;
  if (family === null && picked.length < 2) return need.two;
  const typeId = family?.productTypeId ?? picked[0].productTypeId ?? null;
  if (typeId === null || picked.some((one) => one.productTypeId !== typeId))
    return need.type;
  const returns = family?.allowsReturn ?? picked[0].allowsReturn;
  return picked.some((one) => one.allowsReturn !== returns)
    ? need.return
    : null;
}

/** What the second half of the form needs, once the products may be joined. */
interface DetailsProps {
  texts: CatalogTexts;
  locale: Locale;
  options: Options;
  picked: readonly AdminProduct[];
  onNote: (note: NoticeState) => void;
  onSaved: (message: string) => void;
}

/** Where the pages of today will lead, and when (C4). */
function Redirects({
  texts,
  locale,
  picked,
  slug,
}: Readonly<{
  texts: CatalogTexts;
  locale: Locale;
  picked: readonly AdminProduct[];
  slug: string;
}>) {
  const t = texts.families.merge;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-lg font-semibold">{t.redirects}</h3>
      <p className="text-sm">{t.redirectsNote}</p>
      <ul className="list-disc pl-6 text-sm break-all">
        {redirectsOf(picked, slug, locale).map(({ from, to }) => (
          <li key={from}>{fill(t.redirect, { from, to })}</li>
        ))}
      </ul>
    </section>
  );
}

/** The button that joins them, with what is still missing. */
function JoinButton({
  texts,
  missing,
  busy,
}: Readonly<{
  texts: CatalogTexts;
  missing: readonly string[];
  busy: boolean;
}>) {
  return (
    <>
      <MissingList texts={texts} missing={missing} />
      <Button
        icon={Combine}
        type="submit"
        disabled={busy || missing.length > 0}
        variant="primary"
        className="self-start"
      >
        {texts.families.merge.submit}
      </Button>
    </>
  );
}

/** Sends the request and says how it went; whether the button waits. */
function useJoin({ texts, onNote, onSaved }: Readonly<DetailsProps>) {
  const t = texts.families.merge;
  const [busy, setBusy] = useState(false);
  async function join(
    name: string,
    request: Parameters<typeof mergeIntoFamily>[0]
  ) {
    setBusy(true);
    onNote({ tone: 'pending', text: fill(t.working, { name }) });
    const result = await mergeIntoFamily(request);
    setBusy(false);
    if (result.ok)
      onSaved(fill(t.done, { name, n: String(result.data.variants.length) }));
    else onNote({ tone: 'error', text: familyFailureText(texts, result) });
  }
  return { busy, join };
}

/** The sizes and colors the type of a product demands, which every variant must have. */
function demandedAxes(options: Options, product: AdminProduct): number[] {
  return options.types
    .filter(({ id }) => id === product.productTypeId)
    .flatMap(({ facetGroups }) => facetGroups)
    .filter(({ isRequired }) => isRequired)
    .map(({ groupId }) => groupId)
    .filter((id) =>
      options.groups.some(
        (group) => group.id === id && group.role === 'variant_axis'
      )
    );
}

/**
 * The axes proposed: the ones two products at least have different values of, and the ones their
 * type demands even when all have the same.
 */
const proposedAxes = (
  axes: readonly DraftAxis[],
  demanded: readonly number[]
) =>
  axes
    .filter(
      ({ group, values }) => values.length > 1 || demanded.includes(group.id)
    )
    .map(({ group }) => group.id);

/** A new family out of loose products: what sets them apart, what they share and their photos. */
function NewFamilyDetails(props: Readonly<DetailsProps>) {
  const { texts, locale, options, picked } = props;
  const t = texts.families;
  const m = t.merge;
  const [first] = picked;
  const shared = useShared(first);
  const offered = axesOfProducts(picked, options.groups);
  const [chosen, setChosen] = useState<readonly number[] | null>(null);
  const demanded = demandedAxes(options, first);
  const axisIds = chosen ?? proposedAxes(offered, demanded);
  // A product without the size its type demands has to be edited first.
  const lacking =
    offered.length === 0 ||
    demanded.some((id) => !offered.some(({ group }) => group.id === id));
  const axes = offered.filter(({ group }) => axisIds.includes(group.id));
  const [visualId, setVisualId] = useState<number | null>();
  const visual = visualAxisOf(axes, visualId);
  const keys = galleryKeysOf(visual);
  const [arranged, setArranged] = useState<Galleries>({});
  const galleries = { ...proposedGalleries(picked, keys), ...arranged };
  const [slug, setSlug] = useState('');
  const { busy, join } = useJoin(props);
  const apart = describedApart(picked, options.groups);
  const missing = [
    ...(axes.length === 0 ? [m.need.axis] : []),
    ...(axes.length > 2 ? [t.need.axes] : []),
    ...(axes.length > 0 && sameCombination(picked, axes) ? [m.need.same] : []),
    ...sharedMissing(
      texts,
      options,
      shared,
      axes.map(({ group }) => group.id)
    ),
    ...photosMissing(texts, visual, galleries),
  ];

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { facetValueIds, facetEvidences, ...fields } = sharedRequestOf(
      new FormData(event.currentTarget),
      options,
      shared
    );
    void join(fields.nameEs, {
      family: {
        ...fields,
        // They all say the same, or they could not be joined.
        allowsReturn: first.allowsReturn,
        slug,
        productTypeId: Number(first.productTypeId),
        axes: axes.map(({ group }) => ({
          groupId: group.id,
          isVisual: group === visual?.group,
        })),
      },
      productIds: picked.map(({ id }) => id),
      facetValueIds,
      facetEvidences,
      galleries: galleriesOf(galleries, keys),
    });
  }

  return (
    <form
      onSubmit={submit}
      aria-label={m.titleNew}
      className="flex max-w-xl flex-col gap-6"
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="text-lg font-semibold">{m.differ}</legend>
        <p className="text-sm">{lacking ? m.noAxis : m.differHelp}</p>
        {offered.map(({ group }) => (
          <label key={group.id} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={axisIds.includes(group.id)}
              onChange={() =>
                setChosen(
                  axisIds.includes(group.id)
                    ? axisIds.filter((id) => id !== group.id)
                    : [...axisIds, group.id]
                )
              }
              className="size-6"
            />
            {group.nameEs}
          </label>
        ))}
      </fieldset>
      <section className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">{m.details}</h3>
        <p className="text-sm">{m.detailsHelp}</p>
        <SlugField
          texts={texts}
          input={{
            value: slug,
            onChange: (event) => setSlug(event.currentTarget.value),
          }}
        />
        {apart && <p className="font-medium">{m.describe}</p>}
        <SharedFields
          texts={texts}
          options={options}
          shared={shared}
          start={first}
          available={picked.reduce(
            (units, one) => units + one.stock - one.reservedStock,
            0
          )}
          strict
          returnable={false}
        />
        <VisualSelect
          texts={texts}
          axes={axes}
          visualId={visual?.group.id ?? null}
          onChange={setVisualId}
        />
        <GalleryPicker
          texts={texts}
          visual={visual}
          galleries={galleries}
          help={m.photosHelp}
          onChange={(key, photos) =>
            setArranged((now) => ({ ...now, [key]: photos }))
          }
        />
      </section>
      <Redirects texts={texts} locale={locale} picked={picked} slug={slug} />
      <JoinButton texts={texts} missing={missing} busy={busy} />
    </form>
  );
}

/** Loose products for a family there is: only what it lacks is asked for. */
function JoinDetails(props: Readonly<DetailsProps & { family: AdminFamily }>) {
  const { texts, locale, options, picked, family } = props;
  const m = texts.families.merge;
  const shared = useShared(family);
  const offered = axesOfProducts(picked, options.groups);
  const axes = family.axes.flatMap(({ groupId }) =>
    offered.filter(({ group }) => group.id === groupId)
  );
  const index = family.axes.findIndex((axis) => axis.isVisual);
  const held = family.variants.map(({ axisValueIds }) => axisValueIds);
  // The colors it has no photos of yet.
  const fresh = (axes[index]?.values ?? []).filter(
    ({ id }) => !held.some((values) => values.includes(id))
  );
  const visual =
    fresh.length === 0 ? null : { group: axes[index].group, values: fresh };
  const keys = visual === null ? [] : galleryKeysOf(visual);
  const [arranged, setArranged] = useState<Galleries>({});
  const galleries = { ...proposedGalleries(picked, keys), ...arranged };
  const { busy, join } = useJoin(props);
  const apart = describedApart([family, ...picked], options.groups);
  const complete = axes.length === family.axes.length;
  const taken = picked.some((product) =>
    held.some((values) =>
      values.every((id) => product.facetValueIds.includes(id))
    )
  );
  const missing = [
    ...(complete ? [] : [m.noAxis]),
    ...(complete && (taken || sameCombination(picked, axes))
      ? [m.need.same]
      : []),
    ...(apart
      ? sharedMissing(
          texts,
          options,
          shared,
          family.axes.map(({ groupId }) => groupId)
        )
      : []),
    ...(visual === null ? [] : photosMissing(texts, visual, galleries)),
  ];

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { facetValueIds, facetEvidences } = sharedRequestOf(
      new FormData(event.currentTarget),
      options,
      shared
    );
    void join(family.nameEs, {
      familyId: family.id,
      productIds: picked.map(({ id }) => id),
      ...(apart && { facetValueIds, facetEvidences }),
      galleries: galleriesOf(galleries, keys),
    });
  }

  return (
    <form
      onSubmit={submit}
      aria-label={fill(m.titleInto, { name: family.nameEs })}
      className="flex max-w-xl flex-col gap-6"
    >
      {apart && (
        <section className="flex flex-col gap-3">
          <p className="font-medium">{m.describe}</p>
          <SharedProperties
            texts={texts}
            options={options}
            shared={shared}
            strict
          />
        </section>
      )}
      {visual !== null && (
        <GalleryPicker
          texts={texts}
          visual={visual}
          galleries={galleries}
          help={m.photosHelp}
          onChange={(key, photos) =>
            setArranged((now) => ({ ...now, [key]: photos }))
          }
        />
      )}
      <Redirects
        texts={texts}
        locale={locale}
        picked={picked}
        slug={family.slug}
      />
      <JoinButton texts={texts} missing={missing} busy={busy} />
    </form>
  );
}

/**
 * Joins loose products that are the same one in another size or color (FC 148 F3, D5): they are
 * checked first, and only when they may be joined the rest is asked for. They keep their SKU, their
 * price, their stock and their history. The photos proposed are those of the first product of each
 * color, and the form says where each page of today will lead and since when (C4).
 *
 * @param texts - `account.catalog` texts.
 * @param locale - Language of the page, for the prices and the addresses.
 * @param pager - The words of «Anterior» and «Siguiente» (`account.cursorPager`).
 * @param family - The family they join, or null for a new one.
 * @param onSaved - Called with the confirmation once the API joined them.
 * @param onCancel - Called to go back to the list.
 */
export function FamilyMergeForm({
  texts,
  locale,
  pager,
  family,
  onSaved,
  onCancel,
}: Readonly<{
  texts: CatalogTexts;
  locale: Locale;
  pager: Messages['account']['cursorPager'];
  family: AdminFamily | null;
  onSaved: (message: string) => void;
  onCancel: () => void;
}>) {
  const t = texts.families.merge;
  const [note, setNote] = useState<NoticeState>(null);
  const [picked, setPicked] = useState<AdminProduct[]>([]);
  const { options } = useCatalogOptions(texts, setNote);
  const problem = pickProblem(texts, picked, family);
  const details = { texts, locale, picked, onNote: setNote, onSaved };
  return (
    <section className="flex flex-col gap-6">
      <Button
        icon={ArrowLeft}
        onClick={onCancel}
        variant="link"
        className="self-start"
      >
        {texts.products.back}
      </Button>
      <h2 className="text-xl font-semibold">
        {family === null
          ? t.titleNew
          : fill(t.titleInto, { name: family.nameEs })}
      </h2>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      <section className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">{t.choose}</h3>
        <p className="text-sm">{t.chooseHelp}</p>
        <ProductPicker
          texts={texts}
          locale={locale}
          pager={pager}
          picked={picked}
          onNote={setNote}
          onChange={setPicked}
        />
      </section>
      {problem !== null && <MissingList texts={texts} missing={[problem]} />}
      {problem === null && options !== null && family === null && (
        // The boxes start from the first product: another first one starts them again.
        <NewFamilyDetails key={picked[0].id} {...details} options={options} />
      )}
      {problem === null && options !== null && family !== null && (
        <JoinDetails {...details} options={options} family={family} />
      )}
    </section>
  );
}
