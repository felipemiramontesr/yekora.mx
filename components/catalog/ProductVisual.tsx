import { Mountain } from 'lucide-react';
import { isDiscipline } from '@/lib/i18n/localeSet';
import { MEDIA_ORIGIN } from '@/lib/api/http';
import { MEDIA_DISPLAY_SIDE, MEDIA_THUMB_SIDE } from '@/lib/catalog/adminTypes';
import { DisciplineIcon } from '../icons/DisciplineIcon';

/** Props of {@link ProductVisual}. */
interface ProductVisualProps {
  /** Product photo (`/v1/media/<sha256>` at `MEDIA_ORIGIN`), or null when it has none. */
  image: { path: string; alt: string; thumbPath?: string } | null;
  /** Discipline slug: picks the pictogram shown when there is no photo. */
  discipline: string;
  /**
   * `eager` for the first photo of a product page, which is also fetched first (FC 091 T2.5: it
   * is the largest paint of the page); cards below the fold load lazily.
   */
  loading?: 'eager' | 'lazy';
}

/**
 * Square product visual: the photo, or the discipline pictogram on petróleo when there is none
 * (a discipline added later in the database gets a generic mountain). The pictogram is
 * decorative because the product name is always next to it.
 */
export function ProductVisual({
  image,
  discipline,
  loading = 'lazy',
}: Readonly<ProductVisualProps>) {
  if (image) {
    return (
      <img
        src={`${MEDIA_ORIGIN}${image.path}`}
        // FC 117 F1: with the 300 px thumbnail at hand the browser picks the version that fits
        // the box (half the page from md up, the whole width below), instead of always the 800.
        srcSet={
          image.thumbPath === undefined
            ? undefined
            : `${MEDIA_ORIGIN}${image.thumbPath} ${MEDIA_THUMB_SIDE}w, ${MEDIA_ORIGIN}${image.path} ${MEDIA_DISPLAY_SIDE}w`
        }
        sizes={
          image.thumbPath === undefined
            ? undefined
            : '(min-width: 768px) 50vw, 100vw'
        }
        alt={image.alt}
        width={800}
        height={800}
        loading={loading}
        // FC 103 F2: a photo below the fold is decoded off the main thread, so scrolling to it
        // never waits; the first one keeps the default, as it is the largest paint.
        decoding={loading === 'lazy' ? 'async' : undefined}
        fetchPriority={loading === 'eager' ? 'high' : undefined}
        className="aspect-square w-full rounded-lg object-cover"
      />
    );
  }
  return (
    <div className="flex aspect-square w-full items-center justify-center rounded-lg bg-petroleo text-marfil">
      {isDiscipline(discipline) ? (
        <DisciplineIcon discipline={discipline} size={72} />
      ) : (
        <Mountain aria-hidden="true" size={72} strokeWidth={1.5} />
      )}
    </div>
  );
}
