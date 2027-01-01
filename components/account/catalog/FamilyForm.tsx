'use client';

import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Plus,
  Save,
  Trash2,
  Undo2,
} from 'lucide-react';
import { type ReactNode, type SubmitEvent, useId, useState } from 'react';
import {
  addFamilyVariants,
  type AdminFamily,
  createFamily,
  type FacetGroup,
  type ProductType,
  updateFamily,
  updateProduct,
} from '@/lib/api/catalogAdminClient';
import {
  type Combination,
  combinationsOf,
  type DraftAxis,
  type DraftRow,
  fieldsOfVariant,
  figuresOf,
  type GalleryKey,
  galleryKeysOf,
  gridProblem,
  isActiveValue,
  isRowInvalid,
  photosOf,
  type RowFields,
  type RowFigures,
  rowsOf,
  skuStartOf,
  variantsOf,
} from '@/lib/catalog/familyDraft';
import { fill } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { Button } from '../../ui/Button';
import { DataTable } from '../../ui/DataTable';
import { Field } from '../../ui/Field';
import { TextField } from '../../ui/TextField';
import { type CatalogTexts, familyFailureText } from './catalogTexts';
import { FIELD } from './formHelpers';
import { imagesOf, type Photo, PhotoList, photosInRange } from './PhotoList';
import {
  type ChosenDisciplines,
  type ChosenProperties,
  DisciplineChoices,
  disciplineFieldsOf,
  disciplinesOf,
  guided,
  MEASURES,
  missingOf,
  NameFields,
  type Options,
  PropertiesSection,
  propertiesChanged,
  propertiesOf,
  propertyFieldsOf,
  QuickAdd,
  ReturnField,
  sharedFieldsOf,
  ShippingFields,
  SlugField,
  TypeSelect,
  useCatalogOptions,
} from './ProductFields';

/** Most properties the variants of a family differ by. */
const MAX_AXES = 2;

/** The photos of each color, or of the whole family. */
export type Galleries = Partial<Record<GalleryKey, Photo[]>>;

/** No figure typed yet. */
const NO_FIGURES: RowFigures = {
  price: '',
  weightGrams: '',
  lengthMm: '',
  widthMm: '',
  heightMm: '',
};

/** The name of a combination: its values, such as «Negro, 26». */
const nameOf = ({ values }: Pick<Combination, 'values'>) =>
  values.map(({ valueEs }) => valueEs).join(', ');

/** A record without one of its entries. */
const without = <T,>(
  record: Readonly<Record<string, T>>,
  name: string
): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== name));

/** Adds something to a list, or takes it away when it is there. */
const switched = <T,>(list: readonly T[], one: T): T[] =>
  list.includes(one) ? list.filter((other) => other !== one) : [...list, one];

/* ---------- what is still missing ---------- */

/**
 * What a form still needs before it can be sent, one line for each, so nobody wonders why its
 * button is off.
 *
 * @param texts - `account.catalog` texts.
 * @param missing - The lines; the empty ones are left out.
 */
export function MissingList({
  texts,
  missing,
}: Readonly<{ texts: CatalogTexts; missing: readonly string[] }>) {
  return (
    <div aria-live="polite">
      {missing.length > 0 && (
        <>
          <p className="font-medium">{texts.families.missing}</p>
          <ul className="list-disc pl-6">
            {missing.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** A line about some names, or none when there are none. */
const naming = (line: string, names: readonly string[]): string[] =>
  names.length === 0 ? [] : [fill(line, { names: names.join(' · ') })];

/* ---------- what the variants share ---------- */

/** The disciplines and the properties of a family while it is captured. */
interface Shared {
  had: ChosenProperties;
  disciplines: ChosenDisciplines;
  setDisciplines: (next: ChosenDisciplines) => void;
  properties: ChosenProperties;
  setProperties: (next: ChosenProperties) => void;
}

/** What a family, or the product it starts from, says of itself. */
type SharedSource = Parameters<typeof propertiesOf>[0] &
  Parameters<typeof disciplinesOf>[0];

/**
 * The disciplines and the properties of a family, from what it starts with.
 *
 * @param source - The family or a product, or null for a new one.
 * @returns What was there, what is chosen and the way to change it.
 */
export function useShared(source: SharedSource): Shared {
  const had = propertiesOf(source);
  const [disciplines, setDisciplines] = useState(() => disciplinesOf(source));
  const [properties, setProperties] = useState(had);
  return { had, disciplines, setDisciplines, properties, setProperties };
}

/** The options without the variant axes, which a family chooses apart. */
const describing = (options: Options): Options => ({
  ...options,
  groups: options.groups.filter((group) => group.role !== 'variant_axis'),
});

/**
 * What is missing of the shared part: a discipline, and the properties its type asks for, the axes
 * it requires and the family does not use among them.
 *
 * @param texts - `account.catalog` texts.
 * @param options - What the form offers.
 * @param shared - From {@link useShared}.
 * @param axisIds - The properties the variants differ by.
 * @param strict - Whether the API will judge the properties; while they stay as they were, what its
 *   type has asked for since is not demanded.
 * @returns A line for each.
 */
export function sharedMissing(
  texts: CatalogTexts,
  options: Options,
  shared: Shared,
  axisIds: readonly number[],
  strict = true
): string[] {
  const { need } = texts.families;
  const chosen = shared.disciplines.all.length === 0 ? [need.discipline] : [];
  if (!strict) return chosen;
  const type = options.types.find((one) => one.id === shared.properties.typeId);
  const axes = (type?.facetGroups ?? [])
    .filter((link) => link.isRequired && !axisIds.includes(link.groupId))
    .flatMap((link) =>
      options.groups.filter(
        (group) =>
          group.id === link.groupId &&
          group.isActive &&
          group.role === 'variant_axis'
      )
    )
    .map((group) => group.nameEs);
  return [
    ...chosen,
    ...naming(need.properties, [
      ...axes,
      ...missingOf(describing(options), shared.had, shared.properties),
    ]),
  ];
}

/**
 * What a form sends of the shared part.
 *
 * @param data - The submitted form.
 * @param options - What it offers.
 * @param shared - From {@link useShared}.
 * @returns The fields of the request.
 */
export function sharedRequestOf(
  data: FormData,
  options: Options,
  shared: Shared
) {
  const { facetValueIds, facetEvidences } = propertyFieldsOf(
    describing(options).groups,
    shared.had,
    shared.properties
  );
  return {
    ...sharedFieldsOf(data),
    ...disciplineFieldsOf(shared.disciplines),
    facetValueIds,
    ...(facetEvidences && { facetEvidences }),
  };
}

/**
 * What every variant of a family is made of: its properties, without sizes nor colors.
 *
 * @param texts - `account.catalog` texts.
 * @param options - What the form offers.
 * @param shared - From {@link useShared}.
 * @param strict - Whether the API will judge the documents again.
 */
export function SharedProperties({
  texts,
  options,
  shared,
  strict,
}: Readonly<{
  texts: CatalogTexts;
  options: Options;
  shared: Shared;
  strict: boolean;
}>) {
  const own = describing(options);
  return (
    <PropertiesSection
      texts={texts}
      options={own}
      missing={missingOf(own, shared.had, shared.properties)}
      had={shared.had}
      chosen={shared.properties}
      strict={strict}
      busy={false}
      onChange={shared.setProperties}
    />
  );
}

/**
 * The fields every variant of a family shares: its name without size or color, its description,
 * its disciplines, its brand, its shipping, whether it is returned and what it is made of.
 *
 * @param texts - `account.catalog` texts.
 * @param options - What the form offers.
 * @param shared - From {@link useShared}.
 * @param start - What the boxes start with; nothing for a new family.
 * @param available - Units to sell, for the notice of a featured product without any.
 * @param strict - Whether the API will judge the documents again.
 * @param returnable - Whether to ask if it is returned; products that are joined already say it.
 */
export function SharedFields({
  texts,
  options,
  shared,
  start,
  available,
  strict,
  returnable = true,
}: Readonly<{
  texts: CatalogTexts;
  options: Options;
  shared: Shared;
  start: Parameters<typeof NameFields>[0]['start'];
  available: number;
  strict: boolean;
  returnable?: boolean;
}>) {
  return (
    <>
      <NameFields texts={texts} start={start} />
      <DisciplineChoices
        texts={texts}
        chosen={shared.disciplines}
        available={available}
        onChange={shared.setDisciplines}
      />
      <ShippingFields texts={texts} brands={options.brands} start={start} />
      {returnable && <ReturnField texts={texts} start={start} />}
      <SharedProperties
        texts={texts}
        options={options}
        shared={shared}
        strict={strict}
      />
    </>
  );
}

/* ---------- sizes and colors ---------- */

/** Adds a value to a property; whether it was. */
type AddValue = (
  group: FacetGroup,
  valueEs: string,
  valueEn: string
) => Promise<boolean>;

/** The values of each property as boxes, with a way to add a missing one on the spot. */
function AxisPicker({
  texts,
  groups,
  chosen,
  busy,
  onChange,
  onAdd,
}: Readonly<{
  texts: CatalogTexts;
  groups: readonly FacetGroup[];
  chosen: readonly number[];
  busy: boolean;
  onChange: (next: number[]) => void;
  onAdd: AddValue;
}>) {
  return groups.map((group) => (
    <fieldset key={group.id} className="flex min-w-0 flex-col gap-2">
      <legend className="font-semibold">{group.nameEs}</legend>
      <div className="flex flex-wrap gap-x-6">
        {group.values.filter(isActiveValue).map((value) => (
          <label key={value.id} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={chosen.includes(value.id)}
              onChange={() => onChange(switched(chosen, value.id))}
              className="size-6"
            />
            {value.valueEs}
          </label>
        ))}
      </div>
      <QuickAdd
        texts={texts}
        group={group}
        busy={busy}
        onAdd={(valueEs, valueEn) => onAdd(group, valueEs, valueEn)}
      />
    </fieldset>
  ));
}

/** The properties with some value chosen, each with those values in the order of its list. */
const axesChosen = (
  groups: readonly FacetGroup[],
  chosen: readonly number[]
): DraftAxis[] =>
  groups
    .map((group) => ({
      group,
      values: group.values.filter((value) => chosen.includes(value.id)),
    }))
    .filter(({ values }) => values.length > 0);

/**
 * Which property decides the photos, if any.
 *
 * @param texts - `account.catalog` texts.
 * @param axes - The properties the variants differ by.
 * @param visualId - The one chosen, or null.
 * @param onChange - Called with the one chosen.
 */
export function VisualSelect({
  texts,
  axes,
  visualId,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  axes: readonly DraftAxis[];
  visualId: number | null;
  onChange: (id: number | null) => void;
}>) {
  const t = texts.families;
  return (
    <Field
      id="family-visual"
      label={t.visual}
      {...t.fields.visual}
      exampleLabel={texts.exampleLabel}
    >
      {(control) => (
        <select
          {...control}
          value={visualId ?? ''}
          onChange={(event) =>
            onChange(Number(event.currentTarget.value) || null)
          }
          className={FIELD}
        >
          <option value="">{t.visualNone}</option>
          {axes.map(({ group }) => (
            <option key={group.id} value={group.id}>
              {group.nameEs}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/**
 * The axis that decides the photos: the one chosen, or the color until someone chooses.
 *
 * @param axes - The properties the variants differ by.
 * @param chosen - The one chosen, null for none and undefined while nobody has.
 * @returns The axis, or null.
 */
export const visualAxisOf = (
  axes: readonly DraftAxis[],
  chosen: number | null | undefined
): DraftAxis | null =>
  axes.find(({ group }) =>
    chosen === undefined ? /colou?r/.test(group.code) : group.id === chosen
  ) ?? null;

/* ---------- photos ---------- */

/** The name of whose photos they are. */
const galleryName = (
  texts: CatalogTexts,
  visual: DraftAxis | null,
  key: GalleryKey
) =>
  visual?.values.find(({ id }) => id === key)?.valueEs ??
  texts.families.photosAll;

/**
 * The photos of a family, one color at a time: each one says how many it has, and choosing it shows
 * them. Without an axis that decides them there is one gallery for all.
 *
 * @param texts - `account.catalog` texts.
 * @param visual - The axis that decides the photos, or null.
 * @param galleries - The photos of each one.
 * @param help - How to fill them in.
 * @param onChange - Called with the photos of one of them after a change.
 */
export function GalleryPicker({
  texts,
  visual,
  galleries,
  help,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  visual: DraftAxis | null;
  galleries: Galleries;
  help: string;
  onChange: (key: GalleryKey, photos: Photo[]) => void;
}>) {
  const t = texts.families;
  const keys = galleryKeysOf(visual);
  const [open, setOpen] = useState<GalleryKey>('base');
  const shown = keys.includes(open) ? open : keys[0];
  const photos = galleries[shown] ?? [];
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="text-lg font-semibold">{t.photos}</legend>
      <p className="text-sm">{help}</p>
      {visual !== null && (
        <div className="flex flex-wrap gap-x-6">
          {keys.map((key) => (
            <label key={key} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name="galleryOf"
                checked={key === shown}
                onChange={() => setOpen(key)}
                className="size-5"
              />
              {fill(t.photosOf, {
                name: galleryName(texts, visual, key),
                n: String(galleries[key]?.length ?? 0),
              })}
            </label>
          ))}
        </div>
      )}
      <PhotoList
        key={shown}
        texts={texts}
        photos={photos}
        onChange={(next) => onChange(shown, next)}
      />
    </fieldset>
  );
}

/**
 * The line about the photos still to add.
 *
 * @param texts - `account.catalog` texts.
 * @param visual - The axis that decides the photos, or null.
 * @param galleries - The photos of each one.
 * @returns One line, or none.
 */
export const photosMissing = (
  texts: CatalogTexts,
  visual: DraftAxis | null,
  galleries: Galleries
): string[] =>
  naming(
    texts.families.need.photos,
    galleryKeysOf(visual)
      .filter((key) => !photosInRange(galleries[key] ?? []))
      .map((key) => galleryName(texts, visual, key))
  );

/**
 * The galleries as the API takes them.
 *
 * @param galleries - The photos of each one.
 * @param keys - The ones to send.
 * @returns The galleries of the request.
 */
export const galleriesOf = (
  galleries: Galleries,
  keys: readonly GalleryKey[]
) =>
  keys.map((key) => ({
    valueId: key === 'base' ? null : key,
    images: imagesOf(galleries[key] ?? []),
  }));

/* ---------- the grid ---------- */

/** The help of each box of the grid, the same of the product form. */
const GUIDES = {
  sku: 'sku',
  slug: 'slug',
  barcode: 'barcode',
  price: 'priceMxn',
  stock: 'stockField',
  weightGrams: 'weight',
  lengthMm: 'length',
  widthMm: 'width',
  heightMm: 'height',
} as const satisfies Record<keyof RowFields, string>;

/** A row the grid draws: a combination about to be created, or a variant there is. */
interface GridLine {
  key: string;
  name: string;
  fields: RowFields;
  /** What can be done with it, besides opening its details. */
  actions: ReactNode;
}

/** Keeps what was typed in a row. */
type OnType = (key: string, patch: Partial<RowFields>) => void;

/**
 * One box of the grid, named after what it is and its combination. Apart from the table it shows
 * its label and how to fill it in; inside, the heading of the column says what it is and the same
 * help on every row would bury the figures, so there both are only for a screen reader.
 */
function Box({
  texts,
  line: { key, name, fields },
  field,
  label,
  onType,
  number = false,
  shown = false,
}: Readonly<{
  texts: CatalogTexts;
  line: GridLine;
  field: keyof RowFields;
  label: string;
  onType: OnType;
  number?: boolean;
  /** Apart from the table, with its label and its help in sight. */
  shown?: boolean;
}>) {
  const id = useId();
  return (
    <div className={shown ? undefined : '[&_label]:sr-only [&_p]:sr-only'}>
      <Field
        id={id}
        label={`${label}: ${name}`}
        {...texts.products.fields[GUIDES[field]]}
        exampleLabel={texts.exampleLabel}
      >
        {(control) => (
          <input
            {...control}
            type={number ? 'number' : 'text'}
            step={number ? 'any' : undefined}
            min={number ? 0 : undefined}
            maxLength={number ? undefined : 160}
            value={fields[field]}
            onChange={(event) =>
              onType(key, { [field]: event.currentTarget.value })
            }
            className={`${FIELD} w-full min-w-0 max-w-64`}
          />
        )}
      </Field>
    </div>
  );
}

/**
 * The grid of combinations: the SKU, the price and the units in sight, and the rest, which is
 * rarely touched, one click away. A saved variant shows its SKU and its units as text: the first is
 * fixed and the second changes in the inventory (FC 084).
 */
function VariantGrid({
  texts,
  caption,
  lines,
  saved,
  onType,
}: Readonly<{
  texts: CatalogTexts;
  caption: string;
  lines: readonly GridLine[];
  saved: boolean;
  onType: OnType;
}>) {
  const t = texts.families;
  const p = texts.products;
  const [open, setOpen] = useState<readonly string[]>([]);
  return (
    <DataTable
      stackBelow="lg"
      caption={caption}
      rowHeader
      columns={[t.combination, p.sku, p.price, p.stock, p.actions]}
      rows={lines.flatMap((line) => {
        const { key, name, fields, actions } = line;
        const wide = open.includes(key);
        const own = { texts, line, onType };
        const row = {
          key,
          cells: [
            name,
            saved ? (
              <span key="sku" className="font-mono">
                {fields.sku}
              </span>
            ) : (
              <Box key="sku" {...own} field="sku" label={p.sku} />
            ),
            <Box
              key="price"
              {...own}
              field="price"
              label={p.priceMxn}
              number
            />,
            saved ? (
              fields.stock
            ) : (
              <Box key="stock" {...own} field="stock" label={p.stock} number />
            ),
            <span key="actions" className="flex flex-wrap gap-3">
              <Button
                icon={wide ? ChevronUp : ChevronDown}
                aria-expanded={wide}
                aria-label={`${wide ? t.less : t.more}: ${name}`}
                onClick={() => setOpen(switched(open, key))}
                variant="link"
              >
                {wide ? t.less : t.more}
              </Button>
              {actions}
            </span>,
          ],
        };
        if (!wide) return [row];
        const details = (
          <div className="grid gap-3 py-2 sm:grid-cols-2 lg:grid-cols-3">
            {!saved && <Box {...own} field="slug" label={p.slug} shown />}
            <Box {...own} field="barcode" label={p.barcode} shown />
            {MEASURES.map(([field, label]) => (
              <Box
                key={field}
                {...own}
                field={field}
                label={p[label]}
                number
                shown
              />
            ))}
          </div>
        );
        return [row, { key: `${key}-more`, span: details }];
      })}
    />
  );
}

/** What was typed and taken away in a grid of new combinations. */
interface GridDraft {
  typed: Readonly<Record<string, Partial<RowFields>>>;
  removed: readonly string[];
}

/** What stops the grid, in words. */
function gridMissing(
  texts: CatalogTexts,
  rows: readonly DraftRow[],
  figures: RowFigures,
  held = 0
): string[] {
  const { need } = texts.families;
  const problem = gridProblem(rows, held);
  return [
    ...(problem === null ? [] : [need[problem]]),
    ...naming(
      need.invalid,
      rows.filter(({ fields }) => isRowInvalid(fields, figures)).map(nameOf)
    ),
  ];
}

/**
 * The grid of the combinations about to be created: each one can be taken out and put back, and one
 * price can be given to all of them again.
 */
function NewCombinations({
  texts,
  rows,
  out,
  draft,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  rows: readonly DraftRow[];
  /** The ones taken out. */
  out: readonly Combination[];
  draft: GridDraft;
  onChange: (next: GridDraft) => void;
}>) {
  const t = texts.families;
  const { typed, removed } = draft;
  const priced = rows.some(({ key }) => typed[key]?.price !== undefined);
  return (
    <>
      {rows.length > 0 && (
        <VariantGrid
          texts={texts}
          caption={t.grid}
          saved={false}
          onType={(key, patch) =>
            onChange({
              ...draft,
              typed: { ...typed, [key]: { ...typed[key], ...patch } },
            })
          }
          lines={rows.map((row) => ({
            key: row.key,
            name: nameOf(row),
            fields: row.fields,
            actions: (
              <Button
                icon={Trash2}
                aria-label={`${t.remove}: ${nameOf(row)}`}
                onClick={() =>
                  onChange({ ...draft, removed: [...removed, row.key] })
                }
                variant="link"
              >
                {t.remove}
              </Button>
            ),
          }))}
        />
      )}
      {priced && (
        <Button
          icon={Undo2}
          onClick={() =>
            onChange({
              ...draft,
              typed: Object.fromEntries(
                Object.entries(typed).map(([key, fields]) => [
                  key,
                  without(fields, 'price'),
                ])
              ),
            })
          }
          className="self-start"
        >
          {t.samePrice}
        </Button>
      )}
      {out.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="font-medium">{t.removed}</p>
          <ul className="flex flex-wrap gap-x-6">
            {out.map((one) => (
              <li key={one.key} className="flex items-center gap-2">
                {nameOf(one)}
                <Button
                  icon={Undo2}
                  aria-label={`${t.restore}: ${nameOf(one)}`}
                  onClick={() =>
                    onChange({
                      ...draft,
                      removed: removed.filter((key) => key !== one.key),
                    })
                  }
                  variant="link"
                >
                  {t.restore}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** The start of every SKU and the figures every new row takes. */
function CommonFigures({
  texts,
  sku,
  figures,
  onSku,
  onFigures,
}: Readonly<{
  texts: CatalogTexts;
  sku: string;
  figures: RowFigures;
  onSku: (next: string) => void;
  onFigures: (next: RowFigures) => void;
}>) {
  const t = texts.families;
  const p = texts.products;
  const number = (name: keyof RowFigures) => ({
    type: 'number',
    required: true,
    value: figures[name],
    onChange: (event: { currentTarget: { value: string } }) =>
      onFigures({ ...figures, [name]: event.currentTarget.value }),
  });
  return (
    <fieldset className="flex max-w-xl flex-col gap-3">
      <legend className="text-lg font-semibold">{t.common}</legend>
      <p className="text-sm">{t.commonHelp}</p>
      <TextField
        id="family-sku"
        label={t.skuBase}
        {...t.fields.skuBase}
        exampleLabel={texts.exampleLabel}
        input={{
          required: true,
          maxLength: 40,
          pattern: String.raw`[A-Z0-9][A-Z0-9\-]*`,
          value: sku,
          onChange: (event) => onSku(event.currentTarget.value),
        }}
      />
      <TextField
        id="family-price"
        label={p.priceMxn}
        {...t.fields.price}
        exampleLabel={texts.exampleLabel}
        input={{ ...number('price'), min: 0.01, step: 0.01 }}
      />
      {MEASURES.map(([name, key]) =>
        guided(texts, key, p[key], (control) => (
          <input
            {...control}
            {...number(name)}
            min={1}
            step={1}
            className={FIELD}
          />
        ))
      )}
    </fieldset>
  );
}

/* ---------- a new family ---------- */

/** What the two halves of the form need from the panel. */
interface FormProps {
  texts: CatalogTexts;
  options: Options;
  /** A value is being added. */
  adding: boolean;
  addValue: ReturnType<typeof useCatalogOptions>['addValue'];
  onNote: (note: NoticeState) => void;
}

/** The variant axes a type asks for, in its order. */
const axesOfType = (
  { groups }: Options,
  type: ProductType | undefined
): FacetGroup[] =>
  (type?.facetGroups ?? []).flatMap((link) =>
    groups.filter(
      (group) =>
        group.id === link.groupId &&
        group.isActive &&
        group.role === 'variant_axis'
    )
  );

/** The capture of a new family: everything is created at once, or nothing is. */
function NewFamily({
  texts,
  options,
  adding,
  addValue,
  onNote,
  onSaved,
}: Readonly<FormProps & { onSaved: (message: string) => void }>) {
  const t = texts.families;
  const shared = useShared(null);
  const [chosen, setChosen] = useState<readonly number[]>([]);
  const [visualId, setVisualId] = useState<number | null>();
  const [sku, setSku] = useState('');
  const [slug, setSlug] = useState('');
  const [figures, setFigures] = useState(NO_FIGURES);
  const [draft, setDraft] = useState<GridDraft>({ typed: {}, removed: [] });
  const [galleries, setGalleries] = useState<Galleries>({});
  const [busy, setBusy] = useState(false);

  const { typeId } = shared.properties;
  const type = options.types.find((one) => one.id === typeId);
  const groups = axesOfType(options, type);
  const axes = axesChosen(groups, chosen);
  const visual = visualAxisOf(axes, visualId);
  const all = combinationsOf(axes);
  const stays = ({ key }: Combination) => !draft.removed.includes(key);
  const rows = rowsOf(all.filter(stays), { sku, slug }, figures, draft.typed);
  // A color none of whose combinations stays needs no photos.
  const pictured =
    visual === null
      ? null
      : {
          ...visual,
          values: visual.values.filter((value) =>
            rows.some(({ values }) => values.includes(value))
          ),
        };
  const missing = [
    ...(type === undefined ? [t.need.type] : []),
    ...(axes.length > MAX_AXES ? [t.need.axes] : []),
    ...gridMissing(texts, rows, figures),
    ...sharedMissing(
      texts,
      options,
      shared,
      axes.map(({ group }) => group.id)
    ),
    ...(rows.length === 0 ? [] : photosMissing(texts, pictured, galleries)),
  ];

  async function submit(event: SubmitEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const request = sharedRequestOf(
      new FormData(event.currentTarget),
      options,
      shared
    );
    const said = { name: request.nameEs, n: String(rows.length) };
    setBusy(true);
    onNote({ tone: 'pending', text: fill(t.creating, said) });
    const result = await createFamily({
      ...request,
      slug,
      productTypeId: id,
      axes: axes.map(({ group }) => ({
        groupId: group.id,
        isVisual: group === visual?.group,
      })),
      galleries: galleriesOf(galleries, galleryKeysOf(pictured)),
      variants: variantsOf(rows),
    });
    setBusy(false);
    if (result.ok) onSaved(fill(t.created, said));
    else onNote({ tone: 'error', text: familyFailureText(texts, result) });
  }

  return (
    <form
      onSubmit={(event) => void submit(event, Number(typeId))}
      aria-label={t.titleNew}
      className="flex flex-col gap-6"
    >
      <div className="flex max-w-xl flex-col gap-3">
        <TypeSelect
          texts={texts}
          types={options.types}
          had={shared.had}
          chosen={shared.properties}
          onChange={shared.setProperties}
        />
      </div>
      <section className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">{t.axes}</h3>
        {type === undefined && <p>{t.chooseType}</p>}
        {type !== undefined && groups.length === 0 && <p>{t.noAxes}</p>}
        {groups.length > 0 && <p className="text-sm">{t.axesHelp}</p>}
        <AxisPicker
          texts={texts}
          groups={groups}
          chosen={chosen}
          busy={adding}
          onChange={setChosen}
          onAdd={async (group, valueEs, valueEn) => {
            const added = await addValue(group, valueEs, valueEn);
            if (added !== null) setChosen((now) => [...now, added.id]);
            return added !== null;
          }}
        />
      </section>
      <CommonFigures
        texts={texts}
        sku={sku}
        figures={figures}
        onSku={setSku}
        onFigures={setFigures}
      />
      {all.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className="text-lg font-semibold">{t.grid}</h3>
          <p className="text-sm">{t.gridHelp}</p>
          <NewCombinations
            texts={texts}
            rows={rows}
            out={all.filter((one) => !stays(one))}
            draft={draft}
            onChange={setDraft}
          />
        </section>
      )}
      <div className="flex max-w-xl flex-col gap-3">
        <h3 className="text-lg font-semibold">{t.sharedHeading}</h3>
        <SlugField
          texts={texts}
          input={{
            value: slug,
            onChange: (event) => setSlug(event.currentTarget.value),
          }}
        />
        <SharedFields
          texts={texts}
          options={options}
          shared={shared}
          start={null}
          available={rows.reduce(
            (units, { fields }) => units + Number(fields.stock),
            0
          )}
          strict
        />
        {rows.length > 0 && (
          <>
            <VisualSelect
              texts={texts}
              axes={axes}
              visualId={visual?.group.id ?? null}
              onChange={setVisualId}
            />
            <GalleryPicker
              texts={texts}
              visual={pictured}
              galleries={galleries}
              help={t.photosHelp}
              onChange={(key, photos) =>
                setGalleries((now) => ({ ...now, [key]: photos }))
              }
            />
          </>
        )}
      </div>
      <MissingList texts={texts} missing={missing} />
      <Button
        icon={Save}
        type="submit"
        disabled={busy || adding || missing.length > 0}
        variant="primary"
        className="self-start"
      >
        {t.create}
      </Button>
    </form>
  );
}

/* ---------- a family there is ---------- */

/** The axes of a family with every value its variants have or may take. */
const axesOfFamily = ({ groups }: Options, family: AdminFamily): FacetGroup[] =>
  family.axes.flatMap(({ groupId }) =>
    groups.filter((group) => group.id === groupId)
  );

/** The axis that decides the photos of a family, with the values its variants have. */
function picturedAxis(options: Options, family: AdminFamily): DraftAxis | null {
  const index = family.axes.findIndex((axis) => axis.isVisual);
  const group = axesOfFamily(options, family)[index];
  if (group === undefined) return null;
  const held = new Set(
    family.variants.map(({ axisValueIds }) => axisValueIds[index])
  );
  return {
    group,
    values: group.values.filter((value) => held.has(value.id)),
  };
}

/** What the variants of a family share: saved at once, and copied to all of them by the API. */
function EditShared({
  texts,
  options,
  family,
  onNote,
  onChanged,
}: Readonly<
  Omit<FormProps, 'adding' | 'addValue'> & {
    family: AdminFamily;
    onChanged: (family: AdminFamily) => void;
  }
>) {
  const t = texts.families;
  const shared = useShared(family);
  const visual = picturedAxis(options, family);
  // Only the galleries touched are kept apart and sent; a color added meanwhile brings its own.
  const [arranged, setArranged] = useState<Galleries>({});
  const galleries: Galleries = {
    ...Object.fromEntries(
      family.galleries.map(({ valueId, images }) => [
        valueId ?? 'base',
        photosOf(images),
      ])
    ),
    ...arranged,
  };
  const [busy, setBusy] = useState(false);
  const strict = propertiesChanged(shared.had, shared.properties);
  const missing = [
    ...sharedMissing(
      texts,
      options,
      shared,
      family.axes.map(({ groupId }) => groupId),
      strict
    ),
    ...photosMissing(texts, visual, galleries),
  ];

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const request = sharedRequestOf(
      new FormData(event.currentTarget),
      options,
      shared
    );
    const said = { name: request.nameEs };
    setBusy(true);
    onNote({ tone: 'pending', text: fill(t.saving, said) });
    const result = await updateFamily(family.id, {
      ...request,
      galleries: galleriesOf(
        galleries,
        galleryKeysOf(visual).filter((key) => key in arranged)
      ),
    });
    setBusy(false);
    if (!result.ok) {
      onNote({ tone: 'error', text: familyFailureText(texts, result) });
      return;
    }
    onNote({ tone: 'success', text: fill(t.saved, said) });
    setArranged({});
    onChanged(result.data);
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-label={t.sharedHeading}
      className="flex max-w-xl flex-col gap-3"
    >
      <h3 className="text-lg font-semibold">{t.sharedHeading}</h3>
      <p className="text-sm">
        {fill(t.fixed, {
          type:
            options.types.find((one) => one.id === family.productTypeId)
              ?.nameEs ?? texts.products.noProductType,
          slug: family.slug,
        })}
      </p>
      <SharedFields
        texts={texts}
        options={options}
        shared={shared}
        start={family}
        available={family.variants.reduce(
          (units, one) => units + one.stock - one.reservedStock,
          0
        )}
        strict={strict}
      />
      <GalleryPicker
        texts={texts}
        visual={visual}
        galleries={galleries}
        help={t.photosHelp}
        onChange={(key, photos) =>
          setArranged((now) => ({ ...now, [key]: photos }))
        }
      />
      <MissingList texts={texts} missing={missing} />
      <Button
        icon={Save}
        type="submit"
        disabled={busy || missing.length > 0}
        variant="primary"
        className="self-start"
      >
        {t.save}
      </Button>
    </form>
  );
}

/** The name of a variant inside its family: its values alone. */
const variantName = (
  groups: readonly FacetGroup[],
  { axisValueIds }: AdminFamily['variants'][number]
) =>
  nameOf({
    values: groups.flatMap((group) =>
      group.values.filter(({ id }) => axisValueIds.includes(id))
    ),
  });

/** The price, the weight, the size and the bar code of each variant, saved row by row. */
function EditVariants({
  texts,
  options,
  family,
  onNote,
  onChanged,
}: Readonly<
  Omit<FormProps, 'adding' | 'addValue'> & {
    family: AdminFamily;
    onChanged: (family: AdminFamily) => void;
  }
>) {
  const t = texts.families;
  const groups = axesOfFamily(options, family);
  const [typed, setTyped] = useState<GridDraft['typed']>({});
  const [busy, setBusy] = useState(false);

  async function save(
    variant: AdminFamily['variants'][number],
    fields: RowFields
  ) {
    const sku = { sku: variant.sku };
    const own = {
      ...figuresOf(fields),
      barcode: fields.barcode.trim() || null,
    };
    setBusy(true);
    onNote({ tone: 'pending', text: fill(texts.products.savingNotice, sku) });
    const result = await updateProduct(variant.id, own);
    setBusy(false);
    if (!result.ok) {
      onNote({ tone: 'error', text: familyFailureText(texts, result) });
      return;
    }
    onNote({ tone: 'success', text: fill(texts.products.saved, sku) });
    setTyped((now) => without(now, String(variant.id)));
    onChanged({
      ...family,
      variants: family.variants.map((one) =>
        one === variant ? { ...one, ...own } : one
      ),
    });
  }

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-lg font-semibold">{t.variantsHeading}</h3>
      <p className="text-sm">{t.variantsHelp}</p>
      <VariantGrid
        texts={texts}
        caption={t.variantsHeading}
        saved
        onType={(key, patch) =>
          setTyped({ ...typed, [key]: { ...typed[key], ...patch } })
        }
        lines={family.variants.map((variant) => {
          const key = String(variant.id);
          const had = fieldsOfVariant(variant);
          const fields = { ...had, ...typed[key] };
          const name = variantName(groups, variant);
          return {
            key,
            name: variant.isActive
              ? name
              : `${name} · ${texts.products.retired}`,
            fields,
            actions: typed[key] && (
              <Button
                icon={Save}
                aria-label={`${t.saveRow}: ${name}`}
                disabled={busy || isRowInvalid(fields, had)}
                onClick={() => void save(variant, fields)}
              >
                {t.saveRow}
              </Button>
            ),
          };
        })}
      />
    </section>
  );
}

/** More sizes or colors for a family: only the combinations it lacks are created. */
function AddVariants({
  texts,
  options,
  adding,
  addValue,
  family,
  onNote,
  onChanged,
}: Readonly<
  FormProps & {
    family: AdminFamily;
    onChanged: (family: AdminFamily) => void;
  }
>) {
  const t = texts.families;
  const groups = axesOfFamily(options, family);
  const held = family.variants.flatMap(({ axisValueIds }) => axisValueIds);
  const [chosen, setChosen] = useState<readonly number[]>(held);
  const [sku, setSku] = useState(() =>
    skuStartOf(family.variants.map((one) => one.sku))
  );
  const [figures, setFigures] = useState<RowFigures>(() => {
    const { price, weightGrams, lengthMm, widthMm, heightMm } = fieldsOfVariant(
      family.variants[0]
    );
    return { price, weightGrams, lengthMm, widthMm, heightMm };
  });
  const axes = axesChosen(groups, chosen);
  const lacking = (now: readonly DraftAxis[]) =>
    now.length < groups.length
      ? []
      : combinationsOf(now).filter(
          ({ values }) =>
            !family.variants.some(({ axisValueIds }) =>
              values.every(({ id }) => axisValueIds.includes(id))
            )
        );
  const all = lacking(axes);
  const [draft, setDraft] = useState<GridDraft>(() => ({
    typed: {},
    // One the family lacks with the values it has was left out on purpose: it can be put back.
    removed: all.map(({ key }) => key),
  }));
  const [galleries, setGalleries] = useState<Galleries>({});
  const [busy, setBusy] = useState(false);

  const stays = ({ key }: Combination) => !draft.removed.includes(key);
  const rows = rowsOf(
    all.filter(stays),
    { sku, slug: family.slug },
    figures,
    draft.typed
  );
  const index = family.axes.findIndex((axis) => axis.isVisual);
  const fresh =
    index === -1
      ? []
      : groups[index].values.filter(
          (value) =>
            !held.includes(value.id) &&
            rows.some(({ values }) => values.includes(value))
        );
  const visual =
    fresh.length === 0 ? null : { group: groups[index], values: fresh };
  const missing = [
    ...gridMissing(texts, rows, figures, family.variants.length),
    ...(visual === null ? [] : photosMissing(texts, visual, galleries)),
  ];

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const said = { name: family.nameEs, n: String(rows.length) };
    setBusy(true);
    onNote({ tone: 'pending', text: fill(t.saving, said) });
    const result = await addFamilyVariants(family.id, {
      variants: variantsOf(rows),
      galleries:
        visual === null ? [] : galleriesOf(galleries, galleryKeysOf(visual)),
    });
    setBusy(false);
    if (!result.ok) {
      onNote({ tone: 'error', text: familyFailureText(texts, result) });
      return;
    }
    onNote({
      tone: 'success',
      text: fill(rows.length === 1 ? t.addedOne : t.added, said),
    });
    onChanged(result.data);
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-label={t.addHeading}
      className="flex flex-col gap-3"
    >
      <h3 className="text-lg font-semibold">{t.addHeading}</h3>
      <p className="text-sm">{t.addHelp}</p>
      <AxisPicker
        texts={texts}
        groups={groups}
        chosen={chosen}
        busy={adding}
        onChange={setChosen}
        onAdd={async (group, valueEs, valueEn) => {
          const added = await addValue(group, valueEs, valueEn);
          if (added !== null) setChosen((now) => [...now, added.id]);
          return added !== null;
        }}
      />
      {rows.length > 0 && (
        <CommonFigures
          texts={texts}
          sku={sku}
          figures={figures}
          onSku={setSku}
          onFigures={setFigures}
        />
      )}
      <NewCombinations
        texts={texts}
        rows={rows}
        out={all.filter((one) => !stays(one))}
        draft={draft}
        onChange={setDraft}
      />
      {visual !== null && (
        <GalleryPicker
          texts={texts}
          visual={visual}
          galleries={galleries}
          help={t.photosHelp}
          onChange={(key, photos) =>
            setGalleries((now) => ({ ...now, [key]: photos }))
          }
        />
      )}
      <MissingList texts={texts} missing={missing} />
      <Button
        icon={Plus}
        type="submit"
        disabled={busy || adding || missing.length > 0}
        variant="primary"
        className="self-start"
      >
        {t.add}
      </Button>
    </form>
  );
}

/**
 * The capture of a product that comes in sizes or colors (FC 148 F3): its type says which ones it
 * may have, the grid builds itself out of those checked, one row per combination, and everything
 * is created at once or nothing is. A refusal keeps all that was typed.
 *
 * One there is keeps its type, its address and its axes, and the form stays open after each save, so
 * nothing typed in another part is lost. What its variants share is saved together;
 * the price, the weight, the size and the bar code of each one, row by row; and more sizes or colors
 * are added as they were the first time.
 *
 * @param texts - `account.catalog` texts.
 * @param family - The family to edit, or null for a new one.
 * @param onSaved - Called with the confirmation once the API created the family.
 * @param onChanged - Called after a change that keeps the form open.
 * @param onCancel - Called to go back to the list.
 */
export function FamilyForm({
  texts,
  family,
  onSaved,
  onChanged,
  onCancel,
}: Readonly<{
  texts: CatalogTexts;
  family: AdminFamily | null;
  onSaved: (message: string) => void;
  onChanged: () => void;
  onCancel: () => void;
}>) {
  const t = texts.families;
  const [note, setNote] = useState<NoticeState>(null);
  const [current, setCurrent] = useState(family);
  const [growing, setGrowing] = useState(false);
  const { options, adding, addValue } = useCatalogOptions(texts, setNote);
  const changed = (next: AdminFamily) => {
    setCurrent(next);
    onChanged();
  };
  const common = { texts, adding, addValue, onNote: setNote };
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
          : fill(t.titleEdit, { name: family.nameEs })}
      </h2>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      {options === null && <output className="block">{texts.loading}</output>}
      {options !== null && current === null && (
        <NewFamily {...common} options={options} onSaved={onSaved} />
      )}
      {options !== null && current !== null && (
        <>
          <EditShared
            texts={texts}
            options={options}
            family={current}
            onNote={setNote}
            onChanged={changed}
          />
          <EditVariants
            texts={texts}
            options={options}
            family={current}
            onNote={setNote}
            onChanged={changed}
          />
          {growing ? (
            <AddVariants
              {...common}
              options={options}
              family={current}
              onChanged={(next) => {
                setGrowing(false);
                changed(next);
              }}
            />
          ) : (
            current.isActive && (
              <Button
                icon={Plus}
                onClick={() => setGrowing(true)}
                className="self-start"
              >
                {t.addHeading}
              </Button>
            )
          )}
        </>
      )}
    </section>
  );
}
