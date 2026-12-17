'use client';

import { Archive, ArchiveRestore, Images, Pencil, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  type AdminProduct,
  listProducts,
  type ProductPage,
  updateProduct,
} from '@/lib/api/catalogAdminClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { CursorPager, useCursorStack } from '../../ui/CursorPager';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { DataTable, useServerSearch } from '../../ui/DataTable';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { GalleryEditor } from './GalleryEditor';
import { ProductForm } from './ProductForm';
import { WithThumb } from '../../catalog/ProductThumb';
import { Button } from '../../ui/Button';

/**
 * Products of the catalog (FC 029 F2b2, F3): every product, active or retired, page by page; a
 * form to create one; per product, editing it and retiring or reactivating it. Nothing is
 * deleted: retiring is `isActive: false` (T2.3c). The gallery is arranged in the media section.
 * Each change says what it saves while it runs and names the product once the API answered
 * (FC 100 F2).
 *
 * @param texts - `account.catalog` texts.
 * @param locale - Language of the page, for the prices.
 * @param pager - The words of «Anterior» and «Siguiente» (`account.cursorPager`).
 * @param inventoryHref - Address of the inventory, offered while editing a product.
 */
export function ProductsPanel({
  texts,
  locale,
  pager,
  inventoryHref,
}: Readonly<{
  texts: CatalogTexts;
  locale: Locale;
  pager: Messages['account']['cursorPager'];
  inventoryHref?: string | null;
}>) {
  const t = texts.products;
  const stack = useCursorStack();
  const [data, setData] = useState<ProductPage | null>(null);
  const [form, setForm] = useState<{ product: AdminProduct | null } | null>(
    null
  );
  const [gallery, setGallery] = useState<AdminProduct | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);

  const { search, query } = useServerSearch(t.search, stack.reset);
  const [loading, setLoading] = useState(true);
  const { cursor } = stack;
  const load = useCallback(async () => {
    setLoading(true);
    const result = await listProducts({ cursor, q: query, lang: locale });
    setLoading(false);
    if (result.ok) setData(result.data);
    else
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
  }, [cursor, query, locale, texts]);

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
    await load();
  }

  if (gallery) {
    return (
      <GalleryEditor
        texts={texts}
        product={gallery}
        onCancel={() => setGallery(null)}
        onSaved={(message) => {
          setGallery(null);
          setNote({ tone: 'success', text: message });
          void load();
        }}
      />
    );
  }
  if (form) {
    return (
      <ProductForm
        texts={texts}
        product={form.product}
        inventoryHref={inventoryHref}
        locale={locale}
        onCancel={() => setForm(null)}
        onSaved={(message) => {
          setForm(null);
          setNote({ tone: 'success', text: message });
          void load();
        }}
      />
    );
  }

  return (
    <section className="flex flex-col gap-6">
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      <Button
        icon={Plus}
        type="button"
        onClick={() => setForm({ product: null })}
        variant="primary"
        className="self-start"
      >
        {t.new}
      </Button>
      {data === null && <output className="block">{texts.loading}</output>}
      {data && (
        <DataTable
          stackBelow="lg"
          caption={t.caption}
          search={search}
          busy={loading}
          empty={<p>{t.empty}</p>}
          rowHeader
          columns={[
            t.sku,
            t.name,
            { label: t.price, align: 'end' },
            { label: t.stock, align: 'end' },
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
              <>
                {product.isActive ? t.active : t.retired}
                {product.isTest && ` · ${t.test}`}
              </>,
              <span key="actions" className="flex flex-wrap gap-3">
                <Button
                  icon={Pencil}
                  type="button"
                  aria-label={`${t.edit}: ${product.nameEs}`}
                  onClick={() => setForm({ product })}
                  variant="link"
                >
                  {t.edit}
                </Button>
                <Button
                  icon={Images}
                  type="button"
                  aria-label={`${t.gallery}: ${product.nameEs}`}
                  onClick={() => setGallery(product)}
                  variant="link"
                >
                  {t.gallery}
                </Button>
                <Button
                  icon={product.isActive ? Archive : ArchiveRestore}
                  type="button"
                  disabled={busy}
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
      {data && (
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
