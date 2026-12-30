'use client';

import { ArrowLeft, Save } from 'lucide-react';
import {
  type ComponentProps,
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useState,
} from 'react';
import {
  type AdminProduct,
  type Brand,
  type CatalogFailure,
  createProduct,
  type FacetGroup,
  listBrands,
  listFacets,
  updateProduct,
} from '@/lib/api/catalogAdminClient';
import type { Locale } from '@/app/i18n';
import { reconcilePrimaryDiscipline } from '@/lib/catalog/adminTypes';
import { fill } from '@/lib/catalog/format';
import { Field } from '../../ui/Field';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { EnglishDisclosure } from './EnglishDisclosure';
import { PriceWithVat } from './PriceWithVat';
import { FIELD, textOf } from './formHelpers';
import { imagesOf, type Photo, PhotoList, photosInRange } from './PhotoList';
import { Button } from '../../ui/Button';

/** Disciplines and shipping classes seeded by migrations 001 and 002: what the lists offer. */
const DISCIPLINES: ReadonlySet<string> = new Set([
  'senderismo',
  'montana',
  'escalada',
  'canonismo',
  'trail-running',
  'campismo',
  'preparacionismo',
]);
const SHIPPING_CLASSES = ['estandar', 'voluminoso'];

/**
 * The shipping class as a guided list (FC 048 T2.3): the ones the store has, each with what it
 * means. The one the product already has is always offered, even when it is not among them (added in
 * the database), so saving never changes it by surprise.
 */
function SlugSelect({
  control,
  name,
  placeholder,
  slugs,
  labels,
  current,
}: Readonly<{
  control: ComponentProps<'select'>;
  name: string;
  placeholder: string;
  slugs: readonly string[];
  labels: Record<string, string>;
  current: string | undefined;
}>) {
  const offered =
    current === undefined || slugs.includes(current)
      ? slugs
      : [...slugs, current];
  return (
    <select
      {...control}
      name={name}
      required
      defaultValue={current ?? ''}
      className={FIELD}
    >
      <option value="">{placeholder}</option>
      {offered.map((slug) => (
        <option key={slug} value={slug}>
          {labels[slug] ?? slug}
        </option>
      ))}
    </select>
  );
}

/** The disciplines chosen in the form: all of them, and which one is the main. */
interface ChosenDisciplines {
  /** In the order the product keeps them; a new one goes last. */
  all: readonly string[];
  /** The main one; empty while none is chosen. */
  main: string;
  /** The one the home page features it in by hand (FC 144), or null: never more than one. */
  featured: string | null;
  /** Its last day as the date field holds it; empty without an end. */
  until: string;
}

/** Not featured by hand, so without a last day either. */
const NOT_FEATURED = { featured: null, until: '' } as const;

/**
 * The disciplines after a box is checked or unchecked (FC 114 T0.1). Checking one never moves the
 * main one; unchecking the main one passes it to the next chosen, as the API does. Unchecking the
 * one it is featured in stops featuring it (FC 144).
 */
function toggled(chosen: ChosenDisciplines, slug: string): ChosenDisciplines {
  const { all, main } = chosen;
  const next = all.includes(slug)
    ? all.filter((one) => one !== slug)
    : [...all, slug];
  return {
    ...chosen,
    ...(chosen.featured === slug ? NOT_FEATURED : {}),
    all: next,
    main:
      next.length === 0 ? '' : reconcilePrimaryDiscipline(next, [main, ...all]),
  };
}

/**
 * What featuring the product by hand takes besides the discipline (FC 144 T2.5): its last day, if
 * it has one, and what the person should know. The notices only tell; none of them stops the save.
 */
function FeaturedDetails({
  texts,
  chosen,
  featured,
  available,
  nameOf,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  chosen: ChosenDisciplines;
  featured: string;
  available: number;
  nameOf: (slug: string) => string;
  onChange: (next: ChosenDisciplines) => void;
}>) {
  const t = texts.products;
  const others = chosen.all.filter((slug) => slug !== featured).map(nameOf);
  return (
    <div className="flex flex-col gap-2 border-l-4 border-ocre pl-4">
      {guided(texts, 'featuredUntil', t.featuredUntil, (control) => (
        <input
          {...control}
          name="featuredUntil"
          type="date"
          value={chosen.until}
          onChange={(event) =>
            onChange({ ...chosen, until: event.currentTarget.value })
          }
          className={FIELD}
        />
      ))}
      {/* Read aloud as they appear, but no result of the form: that is the notice's (FC 100). */}
      <div aria-live="polite" className="flex flex-col gap-2 text-sm">
        {others.length > 0 && (
          <p>
            {fill(t.featuredOthers, {
              name: nameOf(featured),
              others: others.join(', '),
            })}
          </p>
        )}
        {available <= 0 && <p>{t.featuredNoStock}</p>}
      </div>
    </div>
  );
}

/**
 * The disciplines of a product (FC 114, K-117): one box per discipline and, next to each one
 * checked, a «Principal» choice: the main one, which names the address and the breadcrumbs, and
 * «Destacar aquí» (FC 144), which one of them at most may have. A
 * discipline the product has that is not among the seven (added in the database) is offered too,
 * so saving never drops it by surprise.
 */
function DisciplineChoices({
  texts,
  chosen,
  available,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  chosen: ChosenDisciplines;
  /** Units the online store can sell, for the notice of a featured product without any. */
  available: number;
  onChange: (next: ChosenDisciplines) => void;
}>) {
  const t = texts.products;
  const { description, example } = t.fields.discipline;
  const names: Readonly<Record<string, string>> = t.disciplineNames;
  const nameOf = (slug: string) => names[slug] ?? slug;
  const extra = chosen.all.filter((slug) => !DISCIPLINES.has(slug));
  return (
    <fieldset
      aria-describedby="product-discipline-hint"
      className="flex flex-col gap-1"
    >
      <legend>{t.discipline}</legend>
      {[...DISCIPLINES, ...extra].map((slug) => {
        const name = nameOf(slug);
        const checked = chosen.all.includes(slug);
        return (
          <div
            key={slug}
            className="flex min-h-11 flex-wrap items-center gap-x-6"
          >
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                name="disciplines"
                value={slug}
                checked={checked}
                onChange={() => onChange(toggled(chosen, slug))}
                className="size-6"
              />
              {name}
            </label>
            {checked && (
              <>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="discipline"
                    value={slug}
                    checked={chosen.main === slug}
                    onChange={() => onChange({ ...chosen, main: slug })}
                    aria-label={fill(t.mainDisciplineOf, { name })}
                    className="size-5"
                  />
                  {t.mainDiscipline}
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="featuredDiscipline"
                    value={slug}
                    checked={chosen.featured === slug}
                    onChange={(event) =>
                      onChange({
                        ...chosen,
                        ...(event.currentTarget.checked
                          ? { featured: slug }
                          : NOT_FEATURED),
                      })
                    }
                    aria-label={fill(t.featureHereOf, { name })}
                    className="size-5"
                  />
                  {t.featureHere}
                </label>
              </>
            )}
          </div>
        );
      })}
      <p id="product-discipline-hint" className="text-sm">
        {description}{' '}
        <span className="font-medium">{`${texts.exampleLabel}: ${example}`}</span>
      </p>
      {chosen.all.length === 0 && (
        <p className="text-sm font-medium">{t.chooseDiscipline}</p>
      )}
      {chosen.featured !== null && (
        <FeaturedDetails
          texts={texts}
          chosen={chosen}
          featured={chosen.featured}
          available={available}
          nameOf={nameOf}
          onChange={onChange}
        />
      )}
    </fieldset>
  );
}

/** The brands and facet groups a product form offers. */
interface Options {
  brands: Brand[];
  groups: FacetGroup[];
}

/**
 * The stock of an existing product, to read only: it changes through inventory movements (FC 084
 * T2.1), so the form never sends it.
 */
function StockNote({
  texts,
  product,
  inventoryHref,
}: Readonly<{
  texts: CatalogTexts;
  product: AdminProduct;
  inventoryHref: string | null;
}>) {
  const t = texts.products;
  return (
    <div className="flex flex-col gap-1">
      <p>
        <span className="font-semibold">{t.stockField}: </span>
        {product.stock}
      </p>
      <p className="text-sm">
        {fill(t.reservedNote, { n: String(product.reservedStock) })}
      </p>
      <p className="text-sm">{t.stockReadOnlyNote}</p>
      {inventoryHref && (
        <a href={inventoryHref} className="tap-target self-start underline">
          {t.openInventory}
        </a>
      )}
    </div>
  );
}

/** What a product form carries besides SKU, slug, stock and disciplines, read from its fields. */
function fieldsOf(data: FormData) {
  const brand = textOf(data, 'brandId');
  return {
    nameEs: textOf(data, 'nameEs'),
    nameEn: textOf(data, 'nameEn'),
    descriptionEs: textOf(data, 'descriptionEs'),
    descriptionEn: textOf(data, 'descriptionEn'),
    // Pesos with cents as typed (4850.10), kept in whole cents like the API.
    priceMxnCents: Math.round(Number(textOf(data, 'price')) * 100),
    brandId: brand === '' ? null : Number(brand),
    shippingClass: textOf(data, 'shippingClass'),
    weightGrams: Number(textOf(data, 'weightGrams')),
    lengthMm: Number(textOf(data, 'lengthMm')),
    widthMm: Number(textOf(data, 'widthMm')),
    heightMm: Number(textOf(data, 'heightMm')),
    allowsReturn: data.has('allowsReturn'),
    facetValueIds: data.getAll('facetValueIds').map(Number),
  };
}

/**
 * A guided field of the form: its label, and how to fill it in with the simplest example, from
 * `account.catalog.products.fields` (FC 046 T2.4).
 */
function guided(
  texts: CatalogTexts,
  name: keyof CatalogTexts['products']['fields'],
  label: string,
  draw: (
    control: Parameters<Parameters<typeof Field>[0]['children']>[0]
  ) => ReactNode
) {
  const { description, example } = texts.products.fields[name];
  return (
    <Field
      key={name}
      id={`product-${name}`}
      label={label}
      description={description}
      example={example}
      exampleLabel={texts.exampleLabel}
    >
      {draw}
    </Field>
  );
}

/**
 * The form of one product, to create it or to edit it (FC 029 F3, T1.1). SKU and slug are typed
 * once: orders and published addresses name them, so an existing product shows them read-only.
 * The price is typed in pesos and sent in cents; the properties are the values of the groups of
 * product properties. A new product is created with its photos (FC 049 T2.3): from 1 to 5,
 * cropped and uploaded here; an existing one keeps arranging them in its gallery editor.
 * It belongs to one or more disciplines, one of them the main one (FC 114), and the home page may
 * feature it by hand in one of them (FC 144).
 * A new product states its units; an existing one only shows them (FC 084).
 *
 * @param texts - `account.catalog` texts.
 * @param product - The product to edit, or null for a new one.
 * @param onSaved - Called with the confirmation once the API accepted the write.
 * @param onCancel - Called to go back to the list.
 * @param inventoryHref - Address of the inventory, or none when the account may not open it.
 * @param locale - Language of the page, for the VAT breakdown of the price (FC 085).
 */
export function ProductForm({
  texts,
  product,
  onSaved,
  onCancel,
  inventoryHref = null,
  locale = 'es-MX',
}: Readonly<{
  texts: CatalogTexts;
  product: AdminProduct | null;
  onSaved: (message: string) => void;
  onCancel: () => void;
  inventoryHref?: string | null;
  locale?: Locale;
}>) {
  const t = texts.products;
  const submitText =
    product === null
      ? { idle: t.create, busy: t.creating }
      : { idle: t.save, busy: t.saving };
  const [options, setOptions] = useState<Options | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [disciplines, setDisciplines] = useState<ChosenDisciplines>({
    // An API from before FC 114 tells the main one alone.
    all: product === null ? [] : (product.disciplines ?? [product.discipline]),
    main: product?.discipline ?? '',
    featured: product?.featuredDiscipline ?? null,
    until: product?.featuredUntil ?? '',
  });
  const [available, setAvailable] = useState(
    product === null ? 0 : product.stock - product.reservedStock
  );

  useEffect(() => {
    void Promise.all([listBrands(), listFacets()]).then(([brands, facets]) => {
      const fail = (reason: CatalogFailure) =>
        setNote({ tone: 'error', text: catalogFailureText(texts, reason) });
      if (!brands.ok) fail(brands.reason);
      else if (!facets.ok) fail(facets.reason);
      else setOptions({ brands: brands.data, groups: facets.data });
    });
  }, [texts]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = {
      ...fieldsOf(data),
      discipline: disciplines.main,
      disciplines: [...disciplines.all],
      featuredDiscipline: disciplines.featured,
      featuredUntil: disciplines.until === '' ? null : disciplines.until,
    };
    const step =
      product === null
        ? {
            sku: textOf(data, 'sku'),
            working: t.creatingNotice,
            done: t.created,
          }
        : { sku: product.sku, working: t.savingNotice, done: t.saved };
    setBusy(true);
    setNote({ tone: 'pending', text: fill(step.working, step) });
    const result =
      product === null
        ? await createProduct({
            sku: textOf(data, 'sku'),
            slug: textOf(data, 'slug'),
            ...fields,
            stock: Number(textOf(data, 'stock')),
            images: imagesOf(photos),
          })
        : await updateProduct(product.id, fields);
    setBusy(false);
    if (result.ok) onSaved(fill(step.done, step));
    else
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
  }

  return (
    <section className="flex flex-col gap-4">
      <Button
        icon={ArrowLeft}
        type="button"
        onClick={onCancel}
        variant="link"
        className="self-start"
      >
        {t.back}
      </Button>
      <h2 className="text-lg font-semibold">
        {product === null ? t.titleNew : t.titleEdit}
      </h2>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      {options === null ? (
        <output className="block">{texts.loading}</output>
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          aria-label={product === null ? t.titleNew : t.titleEdit}
          className="flex max-w-xl flex-col gap-3"
        >
          {product === null ? (
            <>
              {guided(texts, 'sku', t.sku, (control) => (
                <input
                  {...control}
                  name="sku"
                  required
                  maxLength={64}
                  pattern="[A-Z0-9][A-Z0-9\-]*"
                  className={FIELD}
                />
              ))}
              {guided(texts, 'slug', t.slug, (control) => (
                <input
                  {...control}
                  name="slug"
                  required
                  maxLength={160}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  className={FIELD}
                />
              ))}
            </>
          ) : (
            <p className="text-sm">
              {t.sku}: {product.sku} · {t.slug}: {product.slug}
            </p>
          )}
          <fieldset className="flex flex-col gap-3">
            <legend className="font-semibold">{texts.bilingual.name}</legend>
            {guided(texts, 'nameEs', t.nameEs, (control) => (
              <input
                {...control}
                name="nameEs"
                required
                maxLength={200}
                defaultValue={product?.nameEs}
                className={FIELD}
              />
            ))}
            <EnglishDisclosure
              label={texts.bilingual.englishRequired}
              filled={Boolean(product?.nameEn)}
            >
              <div className="flex flex-col">
                {guided(texts, 'nameEn', t.nameEn, (control) => (
                  <input
                    {...control}
                    name="nameEn"
                    required
                    maxLength={200}
                    defaultValue={product?.nameEn}
                    className={FIELD}
                  />
                ))}
              </div>
            </EnglishDisclosure>
          </fieldset>
          <fieldset className="flex flex-col gap-3">
            <legend className="font-semibold">
              {texts.bilingual.description}
            </legend>
            {guided(texts, 'descriptionEs', t.descriptionEs, (control) => (
              <textarea
                {...control}
                name="descriptionEs"
                rows={4}
                maxLength={10000}
                defaultValue={product?.descriptionEs}
                className={FIELD}
              />
            ))}
            <EnglishDisclosure
              label={texts.bilingual.englishOptional}
              filled={Boolean(product?.descriptionEn)}
            >
              <div className="flex flex-col">
                {guided(texts, 'descriptionEn', t.descriptionEn, (control) => (
                  <textarea
                    {...control}
                    name="descriptionEn"
                    rows={4}
                    maxLength={10000}
                    defaultValue={product?.descriptionEn}
                    className={FIELD}
                  />
                ))}
              </div>
            </EnglishDisclosure>
          </fieldset>
          <PriceWithVat
            texts={texts}
            label={t.priceMxn}
            initialCents={product?.priceMxnCents}
            locale={locale}
          />
          {product === null ? (
            guided(texts, 'stockField', t.stockField, (control) => (
              <input
                {...control}
                name="stock"
                type="number"
                required
                min={0}
                step={1}
                defaultValue={0}
                onChange={(event) =>
                  setAvailable(Number(event.currentTarget.value))
                }
                className={FIELD}
              />
            ))
          ) : (
            <StockNote
              texts={texts}
              product={product}
              inventoryHref={inventoryHref}
            />
          )}
          <DisciplineChoices
            texts={texts}
            chosen={disciplines}
            available={available}
            onChange={setDisciplines}
          />
          {guided(texts, 'brand', t.brand, (control) => (
            <select
              {...control}
              name="brandId"
              defaultValue={product?.brandId ?? ''}
              className={FIELD}
            >
              <option value="">{t.noBrand}</option>
              {options.brands
                .filter(
                  (brand) => brand.isActive || brand.id === product?.brandId
                )
                .map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}
                  </option>
                ))}
            </select>
          ))}
          {guided(texts, 'shippingClass', t.shippingClass, (control) => (
            <SlugSelect
              control={control}
              name="shippingClass"
              placeholder={t.chooseShippingClass}
              slugs={SHIPPING_CLASSES}
              labels={t.shippingClassNames}
              current={product?.shippingClass}
            />
          ))}
          {(
            [
              ['weightGrams', 'weight', t.weight],
              ['lengthMm', 'length', t.length],
              ['widthMm', 'width', t.width],
              ['heightMm', 'height', t.height],
            ] as const
          ).map(([name, key, label]) =>
            guided(texts, key, label, (control) => (
              <input
                {...control}
                name={name}
                type="number"
                required
                min={1}
                step={1}
                defaultValue={product?.[name]}
                className={FIELD}
              />
            ))
          )}
          {guided(texts, 'allowsReturn', t.allowsReturn, (control) => (
            <input
              {...control}
              name="allowsReturn"
              type="checkbox"
              defaultChecked={product?.allowsReturn ?? true}
              className="size-6 self-start"
            />
          ))}
          {options.groups
            .filter((group) => group.isActive)
            .map((group) => (
              <fieldset key={group.id} className="flex flex-col gap-2">
                <legend>{`${t.facets}: ${group.nameEs}`}</legend>
                {group.values.map((value) => (
                  <label key={value.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="facetValueIds"
                      value={value.id}
                      defaultChecked={product?.facetValueIds.includes(value.id)}
                    />
                    {value.valueEs}
                  </label>
                ))}
              </fieldset>
            ))}
          {product === null && (
            <fieldset className="flex flex-col gap-2">
              <legend>{t.photos.title}</legend>
              <p>{t.photos.help}</p>
              <PhotoList texts={texts} photos={photos} onChange={setPhotos} />
            </fieldset>
          )}
          <Button
            icon={Save}
            type="submit"
            disabled={
              busy ||
              disciplines.all.length === 0 ||
              (product === null && !photosInRange(photos))
            }
            variant="primary"
            className="self-start"
          >
            {busy ? submitText.busy : submitText.idle}
          </Button>
        </form>
      )}
    </section>
  );
}
