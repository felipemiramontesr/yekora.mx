'use client';

import { ArrowLeft, Save } from 'lucide-react';
import { useState } from 'react';
import {
  type AdminProduct,
  replaceGallery,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { imagesOf, type Photo, PhotoList, photosInRange } from './PhotoList';
import { Button } from '../../ui/Button';

/**
 * The gallery of one product (FC 029 F3, T1.2): its photos in order, the first one primary, each
 * with its alt text in both languages; add a photo through the crop panel, move it, remove it,
 * and save. A photo uploaded but not saved is not in the gallery yet. Removing a photo retires it
 * (T2.3c): the image stays stored and can come back. From 1 to 5 photos (FC 049 T2.4): saving is
 * off outside that range.
 *
 * @param texts - `account.catalog` texts.
 * @param product - The product whose gallery is edited.
 * @param onSaved - Called with the confirmation once the API accepted the gallery.
 * @param onCancel - Called to go back to the list.
 */
export function GalleryEditor({
  texts,
  product,
  onSaved,
  onCancel,
}: Readonly<{
  texts: CatalogTexts;
  product: AdminProduct;
  onSaved: (message: string) => void;
  onCancel: () => void;
}>) {
  const t = texts.media;
  const [photos, setPhotos] = useState<Photo[]>(() =>
    product.gallery.map((image) => ({
      sha256: image.sha256,
      thumbSha256: image.thumbSha256 ?? null,
      zoomSha256: image.zoomSha256 ?? null,
      width: image.width,
      altEs: image.altEs ?? '',
      altEn: image.altEn ?? '',
    }))
  );
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const images = imagesOf(photos);
    setBusy(true);
    setNote({
      tone: 'pending',
      text: fill(t.savingNotice, { sku: product.sku }),
    });
    const result = await replaceGallery(product.id, { images });
    setBusy(false);
    if (result.ok) {
      onSaved(fill(t.saved, { sku: product.sku, count: images.length }));
      return;
    }
    setNote({ tone: 'error', text: catalogFailureText(texts, result.reason) });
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
        {fill(t.title, { name: product.nameEs })}
      </h2>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      <PhotoList texts={texts} photos={photos} onChange={setPhotos} />
      <Button
        icon={Save}
        type="button"
        disabled={busy || !photosInRange(photos)}
        onClick={() => void save()}
        variant="primary"
        className="self-start"
      >
        {busy ? t.saving : t.save}
      </Button>
    </section>
  );
}
