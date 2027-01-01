'use client';

import { ArrowLeft, Save } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import {
  type AdminProduct,
  createProduct,
  type FacetGroup,
  updateProduct,
} from '@/lib/api/catalogAdminClient';
import type { Locale } from '@/app/i18n';
import { isActiveValue } from '@/lib/catalog/familyDraft';
import { fill } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { Button } from '../../ui/Button';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { FIELD, textOf } from './formHelpers';
import { imagesOf, type Photo, PhotoList, photosInRange } from './PhotoList';
import { PriceWithVat } from './PriceWithVat';
import {
  DisciplineChoices,
  disciplineFieldsOf,
  disciplinesOf,
  guided,
  MEASURES,
  missingOf,
  NameFields,
  PropertiesSection,
  propertiesChanged,
  propertiesOf,
  propertyFieldsOf,
  ReturnField,
  sharedFieldsOf,
  ShippingFields,
  SlugField,
  TypeSelect,
  useCatalogOptions,
} from './ProductFields';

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
  return {
    ...sharedFieldsOf(data),
    // Pesos with cents as typed (4850.10), kept in whole cents like the API.
    priceMxnCents: Math.round(Number(textOf(data, 'price')) * 100),
    weightGrams: Number(textOf(data, 'weightGrams')),
    lengthMm: Number(textOf(data, 'lengthMm')),
    widthMm: Number(textOf(data, 'widthMm')),
    heightMm: Number(textOf(data, 'heightMm')),
  };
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
  const [note, setNote] = useState<NoticeState>(null);
  const { options, adding, addValue } = useCatalogOptions(texts, setNote);
  const [saving, setSaving] = useState(false);
  const busy = saving || adding;
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [disciplines, setDisciplines] = useState(() => disciplinesOf(product));
  const had = propertiesOf(product);
  const [properties, setProperties] = useState(had);
  const [available, setAvailable] = useState(
    product === null ? 0 : product.stock - product.reservedStock
  );

  /** Adds a value to a variant axis and chooses it, keeping everything typed (FC 147). */
  async function addAndChoose(
    group: FacetGroup,
    valueEs: string,
    valueEn: string
  ) {
    const added = await addValue(group, valueEs, valueEn);
    if (added === null) return false;
    const siblings = new Set(
      group.values.filter(isActiveValue).map((one) => one.id)
    );
    setProperties((now) => ({
      ...now,
      values: [...now.values.filter((id) => !siblings.has(id)), added.id],
    }));
    return true;
  }

  async function submit(
    event: SubmitEvent<HTMLFormElement>,
    groups: readonly FacetGroup[]
  ) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const barcode = textOf(data, 'barcode');
    const fields = {
      ...fieldsOf(data),
      ...propertyFieldsOf(groups, had, properties),
      ...disciplineFieldsOf(disciplines),
      ...(barcode === (product?.barcode ?? '')
        ? {}
        : { barcode: barcode || null }),
    };
    const step =
      product === null
        ? {
            sku: textOf(data, 'sku'),
            working: t.creatingNotice,
            done: t.created,
          }
        : { sku: product.sku, working: t.savingNotice, done: t.saved };
    setSaving(true);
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
    setSaving(false);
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
              <SlugField texts={texts} />
            </>
          ) : (
            <p className="text-sm">
              {t.sku}: {product.sku} · {t.slug}: {product.slug}
            </p>
          )}
          <NameFields texts={texts} start={product} />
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
          <ShippingFields
            texts={texts}
            brands={options.brands}
            start={product}
          />
          {MEASURES.map(([name, key]) =>
            guided(texts, key, t[key], (control) => (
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
          <ReturnField texts={texts} start={product} />
          {guided(texts, 'barcode', t.barcode, (control) => (
            <input
              {...control}
              name="barcode"
              minLength={4}
              maxLength={64}
              pattern="[A-Za-z0-9._\-]+"
              defaultValue={product?.barcode ?? ''}
              className={FIELD}
            />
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
            onAdd={addAndChoose}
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
