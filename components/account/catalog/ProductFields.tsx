/**
 * The fields the forms of the catalog share (FC 148 F3): a product and a family of them are
 * described alike, so both draw their type, names, disciplines, brand, shipping and properties from
 * here. A form keeps what is its own: the price and the stock of a product, the grid of a family.
 *
 * @module
 */
'use client';

import { Plus, X } from 'lucide-react';
import {
  type ChangeEvent,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useState,
} from 'react';
import {
  type Brand,
  type CatalogFailure,
  createFacetValue,
  type FacetGroup,
  listBrands,
  listFacets,
  listProductTypes,
  type ProductType,
} from '@/lib/api/catalogAdminClient';
import { reconcilePrimaryDiscipline } from '@/lib/catalog/adminTypes';
import { isActiveValue } from '@/lib/catalog/familyDraft';
import { fill } from '@/lib/catalog/format';
import { isPropertyPubliclyVisible } from '@/lib/catalog/productTypeRules';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import { TextField } from '../../ui/TextField';
import type { NoticeState } from '../../ui/ActionNotice';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { EnglishDisclosure } from './EnglishDisclosure';
import { FIELD, textOf } from './formHelpers';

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
export interface ChosenDisciplines {
  /** In the order the product keeps them; a new one goes last. */
  all: readonly string[];
  /** The main one; empty while none is chosen. */
  main: string;
  /** The one the home page features it in by hand (FC 144), or null: never more than one. */
  featured: string | null;
  /** Its last day as the date field holds it; empty without an end. */
  until: string;
}

/** What a product or a family says of its disciplines; an API from before FC 114 tells the main one alone. */
interface Disciplined {
  discipline: string;
  disciplines?: readonly string[];
  featuredDiscipline?: string | null;
  featuredUntil?: string | null;
}

/**
 * The disciplines a form starts with.
 *
 * @param source - The product or the family, or null for a new one.
 * @returns Its disciplines, or none.
 */
export const disciplinesOf = (
  source: Disciplined | null
): ChosenDisciplines => ({
  all: source === null ? [] : (source.disciplines ?? [source.discipline]),
  main: source?.discipline ?? '',
  featured: source?.featuredDiscipline ?? null,
  until: source?.featuredUntil ?? '',
});

/**
 * The disciplines as the API takes them.
 *
 * @param chosen - The ones chosen in the form.
 * @returns The fields of the request.
 */
export const disciplineFieldsOf = (chosen: ChosenDisciplines) => ({
  discipline: chosen.main,
  disciplines: [...chosen.all],
  featuredDiscipline: chosen.featured,
  featuredUntil: chosen.until === '' ? null : chosen.until,
});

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
export function DisciplineChoices({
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

/** The brands, properties and types a form of the catalog offers. */
export interface Options {
  brands: Brand[];
  groups: FacetGroup[];
  types: ProductType[];
}

/** One value of a property. */
type FacetValue = FacetGroup['values'][number];

/** The type, the values and the documents chosen in the form (FC 147). */
export interface ChosenProperties {
  typeId: number | null;
  values: readonly number[];
  /** The document of a value as typed, by the id of the value. */
  documents: Readonly<Record<number, string>>;
}

/** What a product or a family has of them; an API from before FC 147 tells the values alone. */
interface Propertied {
  productTypeId?: number | null;
  facetValueIds: readonly number[];
  facetEvidences?: readonly { valueId: number; evidenceUrl: string }[];
}

/**
 * The type, the values and the documents a form starts with.
 *
 * @param product - The product or the family, or null for a new one.
 * @returns What it has, or nothing.
 */
export function propertiesOf(product: Propertied | null): ChosenProperties {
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

/**
 * Whether the type, the set of values or a document of them is no longer what there was.
 *
 * @param had - What the product or the family had.
 * @param chosen - What the form holds.
 * @returns Whether the API will judge them again.
 */
export function propertiesChanged(
  had: ChosenProperties,
  chosen: ChosenProperties
): boolean {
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

/**
 * The names of what the chosen type requires and has no active value yet (FC 147 T1.2 R).
 *
 * @param options - What the form offers, or null while it loads.
 * @param had - What the product or the family had.
 * @param chosen - What the form holds.
 * @returns The names in Spanish.
 */
export function missingOf(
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

/**
 * What a form sends of the properties: the type only when it changed, the documents asked.
 *
 * @param groups - Every property.
 * @param had - What the product or the family had.
 * @param chosen - What the form holds.
 * @returns The fields of the request.
 */
export function propertyFieldsOf(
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
export function QuickAdd({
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
  /** Adds a missing value of a variant axis; left out where no axis is shown. */
  onAdd?: (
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
          {group.isActive && onAdd && (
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
export function PropertiesSection({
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

/**
 * The guided list of what the product is (FC 147): the active types and the one it has.
 */
export function TypeSelect({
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
 * A guided field of the form: its label, and how to fill it in with the simplest example, from
 * `account.catalog.products.fields` (FC 046 T2.4).
 *
 * @param texts - `account.catalog` texts.
 * @param name - The field, as the texts name it.
 * @param label - What it is called.
 * @param draw - Draws its control.
 * @returns The field.
 */
export function guided(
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

/** What the common fields of a product or of a family start with. */
interface SharedStart {
  nameEs: string;
  nameEn: string;
  descriptionEs: string;
  descriptionEn: string;
  brandId: number | null;
  shippingClass: string;
  allowsReturn: boolean;
}

/**
 * What a form sends of {@link NameFields}, {@link ShippingFields} and {@link ReturnField}.
 *
 * @param data - The submitted form.
 * @returns The fields of the request.
 */
export function sharedFieldsOf(data: FormData): SharedStart {
  const brand = textOf(data, 'brandId');
  return {
    nameEs: textOf(data, 'nameEs'),
    nameEn: textOf(data, 'nameEn'),
    descriptionEs: textOf(data, 'descriptionEs'),
    descriptionEn: textOf(data, 'descriptionEn'),
    brandId: brand === '' ? null : Number(brand),
    shippingClass: textOf(data, 'shippingClass'),
    allowsReturn: data.has('allowsReturn'),
  };
}

/**
 * The address of the page of a new product or of a new family.
 *
 * @param texts - `account.catalog` texts.
 * @param input - More attributes of the box.
 */
export function SlugField({
  texts,
  input,
}: Readonly<{ texts: CatalogTexts; input?: ComponentProps<'input'> }>) {
  return guided(texts, 'slug', texts.products.slug, (control) => (
    <input
      {...control}
      name="slug"
      required
      maxLength={160}
      pattern="[a-z0-9]+(-[a-z0-9]+)*"
      className={FIELD}
      {...input}
    />
  ));
}

/**
 * The name and the description in both languages.
 *
 * @param texts - `account.catalog` texts.
 * @param start - What they start with; nothing for a new one.
 */
export function NameFields({
  texts,
  start,
}: Readonly<{ texts: CatalogTexts; start: SharedStart | null }>) {
  const t = texts.products;
  return (
    <>
      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{texts.bilingual.name}</legend>
        {guided(texts, 'nameEs', t.nameEs, (control) => (
          <input
            {...control}
            name="nameEs"
            required
            maxLength={200}
            defaultValue={start?.nameEs}
            className={FIELD}
          />
        ))}
        <EnglishDisclosure
          label={texts.bilingual.englishRequired}
          filled={Boolean(start?.nameEn)}
        >
          <div className="flex flex-col">
            {guided(texts, 'nameEn', t.nameEn, (control) => (
              <input
                {...control}
                name="nameEn"
                required
                maxLength={200}
                defaultValue={start?.nameEn}
                className={FIELD}
              />
            ))}
          </div>
        </EnglishDisclosure>
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{texts.bilingual.description}</legend>
        {guided(texts, 'descriptionEs', t.descriptionEs, (control) => (
          <textarea
            {...control}
            name="descriptionEs"
            rows={4}
            maxLength={10000}
            defaultValue={start?.descriptionEs}
            className={FIELD}
          />
        ))}
        <EnglishDisclosure
          label={texts.bilingual.englishOptional}
          filled={Boolean(start?.descriptionEn)}
        >
          <div className="flex flex-col">
            {guided(texts, 'descriptionEn', t.descriptionEn, (control) => (
              <textarea
                {...control}
                name="descriptionEn"
                rows={4}
                maxLength={10000}
                defaultValue={start?.descriptionEn}
                className={FIELD}
              />
            ))}
          </div>
        </EnglishDisclosure>
      </fieldset>
    </>
  );
}

/**
 * The brand and the shipping class.
 *
 * @param texts - `account.catalog` texts.
 * @param brands - Every brand; the retired ones show only when already chosen.
 * @param start - What they start with; nothing for a new one.
 */
export function ShippingFields({
  texts,
  brands,
  start,
}: Readonly<{
  texts: CatalogTexts;
  brands: readonly Brand[];
  start: SharedStart | null;
}>) {
  const t = texts.products;
  return (
    <>
      {guided(texts, 'brand', t.brand, (control) => (
        <select
          {...control}
          name="brandId"
          defaultValue={start?.brandId ?? ''}
          className={FIELD}
        >
          <option value="">{t.noBrand}</option>
          {brands
            .filter((brand) => brand.isActive || brand.id === start?.brandId)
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
          current={start?.shippingClass}
        />
      ))}
    </>
  );
}

/**
 * Whether it may be returned (FC 073).
 *
 * @param texts - `account.catalog` texts.
 * @param start - What it starts with; yes for a new one.
 */
export function ReturnField({
  texts,
  start,
}: Readonly<{ texts: CatalogTexts; start: SharedStart | null }>) {
  const t = texts.products;
  return guided(texts, 'allowsReturn', t.allowsReturn, (control) => (
    // A box of 24 px in a target of 44 (FC 147 T2.5).
    <label
      htmlFor={control.id}
      className="flex min-h-11 min-w-11 items-center self-start"
    >
      <input
        {...control}
        name="allowsReturn"
        type="checkbox"
        defaultChecked={start?.allowsReturn ?? true}
        className="size-6"
      />
    </label>
  ));
}

/** The weight and the size: the name of each box and the key of its texts. */
export const MEASURES = [
  ['weightGrams', 'weight'],
  ['lengthMm', 'length'],
  ['widthMm', 'width'],
  ['heightMm', 'height'],
] as const;

/**
 * What the forms of the catalog offer, read once, and the way to add a value to a property without
 * leaving them (FC 147).
 *
 * @param texts - `account.catalog` texts.
 * @param onNote - Says how it went.
 * @returns The options, or null while they load; whether a value is being added; and the way to.
 */
export function useCatalogOptions(
  texts: CatalogTexts,
  onNote: (note: NoticeState) => void
) {
  const [options, setOptions] = useState<Options | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    void Promise.all([listBrands(), listFacets(), listProductTypes()]).then(
      ([brands, facets, types]) => {
        const fail = (reason: CatalogFailure) =>
          onNote({ tone: 'error', text: catalogFailureText(texts, reason) });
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
  }, [texts, onNote]);

  /** Adds a value to a variant axis; null when it was refused. */
  async function addValue(
    group: FacetGroup,
    valueEs: string,
    valueEn: string
  ): Promise<FacetValue | null> {
    setAdding(true);
    const result = await createFacetValue(group.id, {
      code: codeOf(valueEs, group),
      valueEs,
      valueEn,
      sortOrder: Math.max(-1, ...group.values.map((one) => one.sortOrder)) + 1,
    });
    setAdding(false);
    if (!result.ok) {
      onNote({ tone: 'error', text: catalogFailureText(texts, result.reason) });
      return null;
    }
    const added = result.data;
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
    onNote({
      tone: 'success',
      text: fill(texts.products.quickAdded, { name: valueEs }),
    });
    return added;
  }

  return { options, adding, addValue };
}
