'use client';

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
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { GalleryEditor } from './GalleryEditor';
import { ProductForm } from './ProductForm';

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

  const { cursor } = stack;
  const load = useCallback(async () => {
    const result = await listProducts(cursor);
    if (result.ok) setData(result.data);
    else
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
  }, [cursor, texts]);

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
      <button
        type="button"
        onClick={() => setForm({ product: null })}
        className="tap-target self-start rounded-lg bg-petroleo px-5 font-semibold text-marfil"
      >
        {t.new}
      </button>
      {data === null && <output className="block">{texts.loading}</output>}
      {data?.items.length === 0 && <p>{t.empty}</p>}
      {data && data.items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{t.sku}</th>
                <th scope="col">{t.name}</th>
                <th scope="col">{t.price}</th>
                <th scope="col">{t.stock}</th>
                <th scope="col">{t.status}</th>
                <th scope="col">{t.actions}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((product) => (
                <tr key={product.id}>
                  <td>{product.sku}</td>
                  <td>{product.nameEs}</td>
                  <td>{formatMoney(product.priceMxnCents, 'MXN', locale)}</td>
                  <td>
                    {product.stock}
                    {product.reservedStock > 0 &&
                      ` · ${fill(t.reserved, { n: String(product.reservedStock) })}`}
                  </td>
                  <td>
                    {product.isActive ? t.active : t.retired}
                    {product.isTest && ` · ${t.test}`}
                  </td>
                  <td className="flex gap-3">
                    <button
                      type="button"
                      aria-label={`${t.edit}: ${product.nameEs}`}
                      onClick={() => setForm({ product })}
                      className="tap-target underline"
                    >
                      {t.edit}
                    </button>
                    <button
                      type="button"
                      aria-label={`${t.gallery}: ${product.nameEs}`}
                      onClick={() => setGallery(product)}
                      className="tap-target underline"
                    >
                      {t.gallery}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`${product.isActive ? t.retire : t.reactivate}: ${product.nameEs}`}
                      onClick={() => void toggle(product)}
                      className="tap-target underline"
                    >
                      {product.isActive ? t.retire : t.reactivate}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && (
        <CursorPager texts={pager} stack={stack} nextCursor={data.nextCursor} />
      )}
    </section>
  );
}
