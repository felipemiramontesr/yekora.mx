'use client';

import {
  Archive,
  ArchiveRestore,
  Combine,
  Images,
  Layers,
  Pencil,
  Plus,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  type AdminFamily,
  type AdminProduct,
  type FamilyPage,
  listFamilies,
  listProducts,
  type ProductPage,
  updateProduct,
} from '@/lib/api/catalogAdminClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { decideProductActionReady } from '@/lib/catalog/productListGuard';
import { numberFormat } from '@/lib/i18n/intlCache';
import { CursorPager, useCursorStack } from '../../ui/CursorPager';
import {
  type NoticeAction,
  type NoticeState,
  NoticeSlot,
} from '../../ui/ActionNotice';
import { DataTable, SearchBox, useServerSearch } from '../../ui/DataTable';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { FamiliesTable } from './FamiliesTable';
import { FamilyForm } from './FamilyForm';
import { FamilyMergeForm } from './FamilyMergeForm';
import { GalleryEditor } from './GalleryEditor';
import { ProductForm } from './ProductForm';
import { WithThumb } from '../../catalog/ProductThumb';
import { Button } from '../../ui/Button';

/** Grams in a kilogram, and millimetres in a centimetre. */
const GRAMS_PER_KG = 1000;
const MM_PER_CM = 10;

/**
 * The weight and size of a product as the list shows them (FC 110 B2): the weight in g below a
 * kilogram and in kg from one up, the size in cm. Nothing is rounded away: a gram is the third
 * decimal of a kilogram and a millimetre the first of a centimetre.
 *
 * @param product - The product, with its weight in g and its size in mm.
 * @param template - `account.catalog.products.physicalValue`.
 * @param locale - Language of the page, for the decimal mark.
 * @returns E.g. `1.25 kg · 50 × 30 × 20.5 cm`.
 */
function physicalOf(
  product: AdminProduct,
  template: string,
  locale: Locale
): string {
  const number = numberFormat(locale, { maximumFractionDigits: 3 });
  const cm = (mm: number) => number.format(mm / MM_PER_CM);
  const weight =
    product.weightGrams < GRAMS_PER_KG
      ? `${number.format(product.weightGrams)} g`
      : `${number.format(product.weightGrams / GRAMS_PER_KG)} kg`;
  return fill(template, {
    weight,
    length: cm(product.lengthMm),
    width: cm(product.widthMm),
    height: cm(product.heightMm),
  });
}

/** What is open instead of the list. */
type Open =
  | { view: 'product'; product: AdminProduct | null }
  | { view: 'gallery'; product: AdminProduct }
  | { view: 'family'; family: AdminFamily | null }
  | { view: 'join'; family: AdminFamily | null };

/**
 * Products of the catalog (FC 029 F2b2, F3): every product, active or retired, page by page; a
 * form to create one; per product, editing it and retiring or reactivating it. Nothing is
 * deleted: retiring is `isActive: false` (T2.3c). Each row shows the weight and size the shipping
 * quote reads (FC 110 B2). The gallery is arranged in the media section.
 * The ones that come in sizes or colors go first, one row for all their variants (FC 148 F3), and
 * the single ones below, each list with its own pages and one search for both.
 * Each change says what it saves while it runs and names the product once the API answered
 * (FC 100 F2). Every action waits for the list to reload after a save (FC 117 T1.3), so a
 * product is never opened as it was before.
 *
 * @param texts - `account.catalog` texts.
 * @param locale - Language of the page, for the prices.
 * @param pager - The words of «Anterior» and «Siguiente» (`account.cursorPager`).
 * @param inventoryHref - Address of the inventory, offered while editing a product.
 * @param onCatalogSaved - Called after each change the API saved, so the bar counts it (FC 116).
 * @param publishAction - «Publicar ahora», offered in the notice of a save.
 */
export function ProductsPanel({
  texts,
  locale,
  pager,
  inventoryHref,
  onCatalogSaved,
  publishAction,
}: Readonly<{
  texts: CatalogTexts;
  locale: Locale;
  pager: Messages['account']['cursorPager'];
  inventoryHref?: string | null;
  onCatalogSaved: () => void;
  publishAction?: NoticeAction;
}>) {
  const t = texts.products;
  const stack = useCursorStack();
  const familyStack = useCursorStack();
  const [data, setData] = useState<ProductPage | null>(null);
  const [families, setFamilies] = useState<FamilyPage | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);

  const { search, query } = useServerSearch(t.search, () => {
    stack.reset();
    familyStack.reset();
  });
  const [loading, setLoading] = useState(true);
  const { cursor } = stack;
  const { cursor: familyCursor } = familyStack;
  const load = useCallback(async () => {
    setLoading(true);
    const [loose, grouped] = await Promise.all([
      listProducts({ cursor, q: query, lang: locale, loose: true }),
      listFamilies({ cursor: familyCursor, q: query }),
    ]);
    setLoading(false);
    if (loose.ok && grouped.ok) {
      setData(loose.data);
      setFamilies(grouped.data);
      return;
    }
    const failed = loose.ok ? grouped : loose;
    if (!failed.ok)
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, failed.reason),
      });
  }, [cursor, familyCursor, query, locale, texts]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(product: AdminProduct) {
    const sku = { sku: product.sku };
    setBusy(true);
    setNote({ tone: 'pending', text: fill(t.savingNotice, sku) });
    const result = await updateProduct(product.id, {
      isActive: !product.isActive,
    });
    setBusy(false);
    if (!result.ok) {
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
      return;
    }
    setNote({
      tone: 'success',
      text: fill(product.isActive ? t.retiredDone : t.reactivatedDone, sku),
    });
    onCatalogSaved();
    await load();
  }

  const ready =
    decideProductActionReady({
      listReady: !loading && data !== null,
      idle: !busy,
      closed: open === null,
    }) === 'PRODUCT_ACTION_ALLOWED';

  const close = () => setOpen(null);
  const saved = (message: string) => {
    close();
    setNote({ tone: 'success', text: message });
    onCatalogSaved();
    void load();
  };
  if (open?.view === 'gallery')
    return (
      <GalleryEditor
        texts={texts}
        product={open.product}
        onCancel={close}
        onSaved={saved}
      />
    );
  if (open?.view === 'product')
    return (
      <ProductForm
        texts={texts}
        product={open.product}
        inventoryHref={inventoryHref}
        locale={locale}
        onCancel={close}
        onSaved={saved}
      />
    );
  if (open?.view === 'family')
    return (
      <FamilyForm
        texts={texts}
        family={open.family}
        onCancel={close}
        onSaved={saved}
        onChanged={() => {
          onCatalogSaved();
          void load();
        }}
      />
    );
  if (open?.view === 'join')
    return (
      <FamilyMergeForm
        texts={texts}
        locale={locale}
        pager={pager}
        family={open.family}
        onCancel={close}
        onSaved={saved}
      />
    );

  const grouped = families !== null && families.items.length > 0;
  // With only families to show, an empty list of single products would say there is nothing.
  const single = data !== null && (data.items.length > 0 || !grouped);

  return (
    <section className="flex flex-col gap-6">
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
        action={publishAction}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          icon={Plus}
          type="button"
          disabled={!ready}
          onClick={() => setOpen({ view: 'product', product: null })}
          variant="primary"
        >
          {t.new}
        </Button>
        <Button
          icon={Layers}
          disabled={!ready}
          onClick={() => setOpen({ view: 'family', family: null })}
          variant="primary"
        >
          {texts.families.new}
        </Button>
        <Button
          icon={Combine}
          disabled={!ready}
          onClick={() => setOpen({ view: 'join', family: null })}
        >
          {texts.families.merge.open}
        </Button>
      </div>
      {data === null && <output className="block">{texts.loading}</output>}
      {data !== null && <SearchBox search={search} />}
      {families !== null && grouped && (
        <FamiliesTable
          texts={texts}
          locale={locale}
          pager={pager}
          page={families}
          stack={familyStack}
          ready={ready}
          busy={loading}
          onBusy={setBusy}
          onNote={setNote}
          onSaved={async () => {
            onCatalogSaved();
            await load();
          }}
          onEdit={(family) => setOpen({ view: 'family', family })}
          onJoin={(family) => setOpen({ view: 'join', family })}
        />
      )}
      {single && grouped && (
        <h2 className="text-lg font-semibold">{texts.families.looseHeading}</h2>
      )}
      {single && (
        <DataTable
          stackBelow="lg"
          caption={t.caption}
          busy={loading}
          empty={
            <p aria-live="polite">
              {query === '' ? t.empty : t.search.noMatches}
            </p>
          }
          rowHeader
          columns={[
            t.sku,
            t.name,
            { label: t.price, align: 'end' },
            { label: t.stock, align: 'end' },
            t.physical,
            t.status,
            t.actions,
          ]}
          rows={data.items.map((product) => ({
            key: product.id,
            cells: [
              <span key="sku" className="font-mono">
                {product.sku}
              </span>,
              <WithThumb key="name" sku={product.sku} size="md">
                {product.nameEs}
              </WithThumb>,
              formatMoney(product.priceMxnCents, 'MXN', locale),
              <>
                {product.stock}
                {product.reservedStock > 0 &&
                  ` · ${fill(t.reserved, { n: String(product.reservedStock) })}`}
              </>,
              physicalOf(product, t.physicalValue, locale),
              <>
                {product.isActive ? t.active : t.retired}
                {product.isTest && ` · ${t.test}`}
              </>,
              <span key="actions" className="flex flex-wrap gap-3">
                <Button
                  icon={Pencil}
                  type="button"
                  aria-label={`${t.edit}: ${product.nameEs}`}
                  disabled={!ready}
                  onClick={() => setOpen({ view: 'product', product })}
                  variant="link"
                >
                  {t.edit}
                </Button>
                <Button
                  icon={Images}
                  type="button"
                  aria-label={`${t.gallery}: ${product.nameEs}`}
                  disabled={!ready}
                  onClick={() => setOpen({ view: 'gallery', product })}
                  variant="link"
                >
                  {t.gallery}
                </Button>
                <Button
                  icon={product.isActive ? Archive : ArchiveRestore}
                  type="button"
                  disabled={!ready}
                  aria-label={`${product.isActive ? t.retire : t.reactivate}: ${product.nameEs}`}
                  onClick={() => void toggle(product)}
                  variant="link"
                >
                  {product.isActive ? t.retire : t.reactivate}
                </Button>
              </span>,
            ],
          }))}
        />
      )}
      {single && (
        <CursorPager
          texts={pager}
          stack={stack}
          nextCursor={data.nextCursor}
          truncated={data.truncated}
        />
      )}
    </section>
  );
}
