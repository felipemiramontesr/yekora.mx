'use client';

import { ArrowLeft, Plus, Save, X } from 'lucide-react';
import {
  type ChangeEvent,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useState,
} from 'react';
import {
  type AdminProduct,
  type Brand,
  type CatalogFailure,
  createFacetValue,
  createProduct,
  type FacetGroup,
  listBrands,
  listFacets,
  listProductTypes,
  type ProductType,
  updateProduct,
} from '@/lib/api/catalogAdminClient';
import type { Locale } from '@/app/i18n';
import { reconcilePrimaryDiscipline } from '@/lib/catalog/adminTypes';
import { fill } from '@/lib/catalog/format';
import { isPropertyPubliclyVisible } from '@/lib/catalog/productTypeRules';
import { Field } from '../../ui/Field';
import { TextField } from '../../ui/TextField';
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

/** The brands, properties and types a product form offers. */
interface Options {
  brands: Brand[];
  groups: FacetGroup[];
  types: ProductType[];
}

/** One value of a property. */
type FacetValue = FacetGroup['values'][number];

/** The type, the values and the documents chosen in the form (FC 147). */
interface ChosenProperties {
  typeId: number | null;
  values: readonly number[];
  /** The document of a value as typed, by the id of the value. */
  documents: Readonly<Record<number, string>>;
}

/** What a product has of type, values and documents; an API from before FC 147 tells the values. */
function propertiesOf(product: AdminProduct | null): ChosenProperties {
  return {
    typeId: product?.productTypeId ?? null,
    values: product?.facetValueIds ?? [],
    documents: Object.fromEntries(
      (product?.facetEvidences ?? []).map((one) => [
        one.valueId,
        one.evidenceUrl,
      ])
    ),
  };
}

/** The document typed for a value, or nothing. */
const documentOf = (chosen: ChosenProperties, id: number) =>
  chosen.documents[id]?.trim() ?? '';

/** A value nobody has retired; an API from before FC 147 tells none, and all are active. */
const isActiveValue = (value: FacetValue) => value.isActive !== false;

/** Whether the type, the set of values or a document of them is no longer what the product had. */
function propertiesChanged(had: ChosenProperties, chosen: ChosenProperties) {
  return (
    had.typeId !== chosen.typeId ||
    had.values.length !== chosen.values.length ||
    chosen.values.some(
      (id) =>
        !had.values.includes(id) ||
        documentOf(had, id) !== documentOf(chosen, id)
    )
  );
}

/** A property as the form draws it: whether the chosen type requires it. */
interface ShownGroup {
  group: FacetGroup;
  required: boolean;
}

/**
 * The properties the form shows: those of the chosen type first, in its order, and then the ones
 * the product has outside it, so nothing it holds is out of sight. Without a type, every active
 * one. A retired property shows only while the product holds a value of it.
 */
function shownGroups(
  { groups, types }: Options,
  had: ChosenProperties,
  chosen: ChosenProperties
): { typed: ShownGroup[]; others: ShownGroup[] } {
  const type = types.find((one) => one.id === chosen.typeId);
  const typed = (type?.facetGroups ?? []).flatMap((link) => {
    const group = groups.find((one) => one.id === link.groupId);
    return group?.isActive
      ? [{ group, required: link.isRequired && type?.isActive === true }]
      : [];
  });
  const held = (group: FacetGroup) =>
    group.values.some(
      ({ id }) => had.values.includes(id) || chosen.values.includes(id)
    );
  const others = groups
    .filter((group) => !typed.some((one) => one.group === group))
    .filter((group) => held(group) || (!type && group.isActive))
    .map((group) => ({ group, required: false }));
  return { typed, others };
}

/** The names of what the chosen type requires and has no active value yet (FC 147 T1.2 R). */
function missingOf(
  options: Options | null,
  had: ChosenProperties,
  chosen: ChosenProperties
): string[] {
  if (options === null) return [];
  return shownGroups(options, had, chosen)
    .typed.filter(
      ({ group, required }) =>
        required &&
        !group.values.some(
          (value) => isActiveValue(value) && chosen.values.includes(value.id)
        )
    )
    .map(({ group }) => group.nameEs);
}

/** What the form sends of the properties: the type only when it changed, the documents asked. */
function propertyFieldsOf(
  groups: readonly FacetGroup[],
  had: ChosenProperties,
  chosen: ChosenProperties
) {
  const picked = groups.flatMap((group) =>
    group.values
      .filter((value) => chosen.values.includes(value.id))
      .map((value) => ({ id: value.id, documented: group.requiresDocument }))
  );
  const facetEvidences = picked
    .filter((one) => one.documented)
    .map(({ id }) => ({
      valueId: id,
      evidenceUrl: documentOf(chosen, id) || null,
    }));
  return {
    facetValueIds: picked.map((one) => one.id),
    ...(chosen.typeId === had.typeId ? {} : { productTypeId: chosen.typeId }),
    ...(facetEvidences.length === 0 ? {} : { facetEvidences }),
  };
}

/**
 * The code of a value added from the form, made of its words: «27.5» is `27-5`. One with neither
 * letters nor digits takes its place in the list.
 */
function codeOf(words: string, group: FacetGroup): string {
  const code = words
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join('-');
  return code || `valor-${group.values.length + 1}`;
}

/**
 * Adds a value to a variant axis without leaving the product (FC 147): its words, and in English
 * only when they differ. It is no form of its own, because it lives inside the product's: Enter
 * adds the value instead of saving the product.
 */
function QuickAdd({
  texts,
  group,
  busy,
  onAdd,
}: Readonly<{
  texts: CatalogTexts;
  group: FacetGroup;
  busy: boolean;
  onAdd: (valueEs: string, valueEn: string) => Promise<boolean>;
}>) {
  const t = texts.products;
  const [open, setOpen] = useState(false);
  const [es, setEs] = useState('');
  const [en, setEn] = useState('');
  const words = es.trim();

  async function add() {
    if (words === '' || busy) return;
    if (!(await onAdd(words, en.trim() || words))) return;
    setOpen(false);
    setEs('');
    setEn('');
  }

  if (!open)
    return (
      <Button
        icon={Plus}
        size="sm"
        onClick={() => setOpen(true)}
        className="self-start"
      >
        {fill(t.quickAdd, { name: group.nameEs })}
      </Button>
    );
  const input = (value: string, onValue: (next: string) => void) => ({
    value,
    maxLength: 100,
    onChange: (event: ChangeEvent<HTMLInputElement>) =>
      onValue(event.currentTarget.value),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      void add();
    },
  });
  return (
    <div className="flex flex-col gap-3 border-l-4 border-ocre pl-4">
      <TextField
        id={`property-${group.id}-new-es`}
        label={t.quickValueEs}
        {...t.fields.quickValueEs}
        exampleLabel={texts.exampleLabel}
        input={input(es, setEs)}
      />
      <TextField
        id={`property-${group.id}-new-en`}
        label={t.quickValueEn}
        {...t.fields.quickValueEn}
        exampleLabel={texts.exampleLabel}
        input={input(en, setEn)}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          icon={Plus}
          size="sm"
          disabled={busy || words === ''}
          onClick={() => void add()}
        >
          {busy ? t.quickAdding : t.quickAddSave}
        </Button>
        <Button
          icon={X}
          size="sm"
          variant="ghost"
          onClick={() => setOpen(false)}
        >
          {t.quickAddCancel}
        </Button>
      </div>
    </div>
  );
}

/**
 * One value as a box. A retired one the product holds says so and may be taken away; a chosen one
 * that needs a document asks for its link, and says when buyers do not see it (FC 147 T1.4).
 */
function ValueBox({
  texts,
  group,
  value,
  chosen,
  strict,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  group: FacetGroup;
  value: FacetValue;
  chosen: ChosenProperties;
  /** The API will judge the documents: the properties are not what they were. */
  strict: boolean;
  onChange: (next: ChosenProperties) => void;
}>) {
  const t = texts.products;
  const checked = chosen.values.includes(value.id);
  const active = isActiveValue(value);
  const asksDocument = checked && group.requiresDocument === true;
  const document = documentOf(chosen, value.id);
  const shown = isPropertyPubliclyVisible(
    group.isActive,
    active,
    asksDocument,
    document !== ''
  );
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          name="facetValueIds"
          value={value.id}
          checked={checked}
          onChange={() =>
            onChange({
              ...chosen,
              values: checked
                ? chosen.values.filter((id) => id !== value.id)
                : [...chosen.values, value.id],
            })
          }
          className="size-6"
        />
        {active ? value.valueEs : `${value.valueEs} · ${t.retired}`}
      </label>
      {asksDocument && (
        <TextField
          id={`property-value-${value.id}-document`}
          label={fill(t.document, { name: value.valueEs })}
          {...t.fields.document}
          exampleLabel={texts.exampleLabel}
          input={{
            type: 'url',
            required: strict,
            maxLength: 500,
            pattern: 'https://.+',
            value: chosen.documents[value.id] ?? '',
            onChange: (event) =>
              onChange({
                ...chosen,
                documents: {
                  ...chosen.documents,
                  [value.id]: event.currentTarget.value,
                },
              }),
          }}
        />
      )}
      {checked && !shown && <p className="text-sm">{t.notShown}</p>}
    </div>
  );
}

/** What the values of a property are chosen with. */
interface PropertyProps {
  texts: CatalogTexts;
  shown: ShownGroup;
  had: ChosenProperties;
  chosen: ChosenProperties;
  strict: boolean;
  busy: boolean;
  onChange: (next: ChosenProperties) => void;
  onAdd: (
    group: FacetGroup,
    valueEs: string,
    valueEn: string
  ) => Promise<boolean>;
}

/**
 * One property of the product (FC 147): a variant axis is a list where one value is chosen, with a
 * way to add a missing one; anything else, one box per value. The retired values the product holds
 * are boxes in both, so taking one away is a decision and never a surprise.
 */
function PropertyChoices({
  texts,
  shown: { group, required },
  had,
  chosen,
  strict,
  busy,
  onChange,
  onAdd,
}: Readonly<PropertyProps>) {
  const t = texts.products;
  const axis = group.role === 'variant_axis';
  const active = group.values.filter(isActiveValue);
  const held = group.values.filter(
    (value) =>
      !isActiveValue(value) &&
      (had.values.includes(value.id) || chosen.values.includes(value.id))
  );
  const name = required ? `${group.nameEs} (${t.requiredMark})` : group.nameEs;
  const choose = (id: string) =>
    onChange({
      ...chosen,
      values: [
        ...chosen.values.filter(
          (one) => !active.some((value) => value.id === one)
        ),
        ...(id === '' ? [] : [Number(id)]),
      ],
    });
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend>{`${t.facets}: ${name}`}</legend>
      {axis && (
        <>
          <Field
            id={`property-${group.id}`}
            label={group.nameEs}
            {...t.fields.axis}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <select
                {...control}
                value={
                  active.find((value) => chosen.values.includes(value.id))
                    ?.id ?? ''
                }
                onChange={(event) => choose(event.currentTarget.value)}
                className={FIELD}
              >
                <option value="">{t.noValue}</option>
                {active.map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.valueEs}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {group.isActive && (
            <QuickAdd
              texts={texts}
              group={group}
              busy={busy}
              onAdd={(valueEs, valueEn) => onAdd(group, valueEs, valueEn)}
            />
          )}
        </>
      )}
      {[...(axis ? [] : active), ...held].map((value) => (
        <ValueBox
          key={value.id}
          texts={texts}
          group={group}
          value={value}
          chosen={chosen}
          strict={strict}
          onChange={onChange}
        />
      ))}
    </fieldset>
  );
}

/**
 * The properties of the product (FC 147): what its type asks for, with what is still to choose, and
 * apart, under their own heading, the ones it has outside the type. Without a type, all of them.
 */
function PropertiesSection({
  options,
  missing,
  ...rest
}: Readonly<
  Omit<PropertyProps, 'shown'> & {
    options: Options;
    missing: readonly string[];
  }
>) {
  const t = rest.texts.products;
  const { typed, others } = shownGroups(options, rest.had, rest.chosen);
  const draw = (shown: ShownGroup) => (
    <PropertyChoices key={shown.group.id} {...rest} shown={shown} />
  );
  if (rest.chosen.typeId === null) return others.map(draw);
  return (
    <>
      {typed.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="font-semibold">{t.typeProperties}</h3>
          {typed.map(draw)}
          {missing.length > 0 && (
            <p className="text-sm font-medium">
              {fill(t.missingRequired, { names: missing.join(', ') })}
            </p>
          )}
        </div>
      )}
      {others.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="font-semibold">{t.otherProperties}</h3>
          <p className="text-sm">{t.otherPropertiesNote}</p>
          {others.map(draw)}
        </div>
      )}
    </>
  );
}

/** The guided list of what the product is (FC 147): the active types and the one it has. */
function TypeSelect({
  texts,
  types,
  had,
  chosen,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  types: readonly ProductType[];
  had: ChosenProperties;
  chosen: ChosenProperties;
  onChange: (next: ChosenProperties) => void;
}>) {
  const t = texts.products;
  return guided(texts, 'productType', t.productType, (control) => (
    <select
      {...control}
      value={chosen.typeId ?? ''}
      onChange={(event) =>
        onChange({
          ...chosen,
          typeId: Number(event.currentTarget.value) || null,
        })
      }
      className={FIELD}
    >
      <option value="">{t.noProductType}</option>
      {types
        .filter((type) => type.isActive || type.id === had.typeId)
        .map((type) => (
          <option key={type.id} value={type.id}>
            {type.isActive ? type.nameEs : `${type.nameEs} · ${t.retired}`}
          </option>
        ))}
    </select>
  ));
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

/** What a product form carries besides SKU, slug, stock, disciplines and properties, read from its fields. */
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
 * feature it by hand in one of them (FC 144). Its type (FC 147) says which properties to ask for.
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
  const had = propertiesOf(product);
  const [properties, setProperties] = useState(had);
  const [available, setAvailable] = useState(
    product === null ? 0 : product.stock - product.reservedStock
  );

  useEffect(() => {
    void Promise.all([listBrands(), listFacets(), listProductTypes()]).then(
      ([brands, facets, types]) => {
        const fail = (reason: CatalogFailure) =>
          setNote({ tone: 'error', text: catalogFailureText(texts, reason) });
        if (!brands.ok) fail(brands.reason);
        else if (!facets.ok) fail(facets.reason);
        else if (!types.ok) fail(types.reason);
        else
          setOptions({
            brands: brands.data,
            groups: facets.data,
            types: types.data,
          });
      }
    );
  }, [texts]);

  /** Adds a value to a variant axis and chooses it, keeping everything typed (FC 147). */
  async function addValue(group: FacetGroup, valueEs: string, valueEn: string) {
    setBusy(true);
    const result = await createFacetValue(group.id, {
      code: codeOf(valueEs, group),
      valueEs,
      valueEn,
      sortOrder: Math.max(-1, ...group.values.map((one) => one.sortOrder)) + 1,
    });
    setBusy(false);
    if (!result.ok) {
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
      return false;
    }
    const added = result.data;
    const siblings = new Set(
      group.values.filter(isActiveValue).map((one) => one.id)
    );
    setOptions(
      (now) =>
        now && {
          ...now,
          groups: now.groups.map((one) =>
            one.id === group.id
              ? { ...one, values: [...one.values, added] }
              : one
          ),
        }
    );
    setProperties((now) => ({
      ...now,
      values: [...now.values.filter((id) => !siblings.has(id)), added.id],
    }));
    setNote({ tone: 'success', text: fill(t.quickAdded, { name: valueEs }) });
    return true;
  }

  async function submit(
    event: SubmitEvent<HTMLFormElement>,
    groups: readonly FacetGroup[]
  ) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = {
      ...fieldsOf(data),
      ...propertyFieldsOf(groups, had, properties),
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

  const strict = product === null || propertiesChanged(had, properties);
  const missing = missingOf(options, had, properties);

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
          onSubmit={(event) => void submit(event, options.groups)}
          aria-label={product === null ? t.titleNew : t.titleEdit}
          className="flex max-w-xl flex-col gap-3"
        >
          <TypeSelect
            texts={texts}
            types={options.types}
            had={had}
            chosen={properties}
            onChange={setProperties}
          />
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
            // A box of 24 px in a target of 44 (FC 147 T2.5).
            <label
              htmlFor={control.id}
              className="flex min-h-11 min-w-11 items-center self-start"
            >
              <input
                {...control}
                name="allowsReturn"
                type="checkbox"
                defaultChecked={product?.allowsReturn ?? true}
                className="size-6"
              />
            </label>
          ))}
          <PropertiesSection
            texts={texts}
            options={options}
            missing={missing}
            had={had}
            chosen={properties}
            strict={strict}
            busy={busy}
            onChange={setProperties}
            onAdd={addValue}
          />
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
              (strict && missing.length > 0) ||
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
