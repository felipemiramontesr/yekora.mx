'use client';

import { Mountain } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { MEDIA_ORIGIN } from '@/lib/api/http';
import {
  createThumbLoader,
  MEDIA_PATH,
  type ThumbIndex,
  thumbOf,
} from '@/lib/catalog/thumbIndex';
import { isDiscipline } from '@/lib/i18n/localeSet';
import { DisciplineIcon } from '../icons/DisciplineIcon';

/** The index of the page, asked of the site once and only when a thumbnail needs it. */
const loadThumbs = createThumbLoader((...request) => fetch(...request));

/** The two fixed boxes: no thumbnail ever moves what is around it (CLS 0). */
const SIZES = {
  sm: { px: 40, box: 'size-10', icon: 20 },
  md: { px: 48, box: 'size-12', icon: 24 },
} as const;

/** Props of {@link ProductThumb}. */
interface ProductThumbProps {
  /** The product, to find its photo in the index of the published catalog. */
  sku?: string;
  /** Its slug, when the screen knows the product only by it (FC 105 F3). */
  slug?: string;
  /** Its photo when the screen already has it; null when it has none. Skips the index. */
  imagePath?: string | null;
  /** Its discipline, for the pictogram; the index gives it when not told. */
  discipline?: string;
  /** `sm` (40 px) in rows and lists, `md` (48 px) in the pack and the panel's product rows. */
  size?: keyof typeof SIZES;
  /** The description of the photo; empty by default, as the product's name is always beside it. */
  alt?: string;
}

/**
 * The thumbnail of a product wherever it is named (FC 105 T1.2, `ProductThumbResolutionGate(P, E)`):
 * its photo when there is a valid path (P) and the browser loaded it (¬E); otherwise the
 * pictogram of its discipline on petroleo, or a mountain when the discipline is unknown. The box
 * is square and fixed, the photo is loaded lazily and decoded off the main thread, and a path
 * that is not a blob of the API is never requested.
 *
 * @param sku - The product, to find its photo in the index.
 * @param slug - Its slug, when the screen knows the product only by it.
 * @param imagePath - Its photo when the screen already has it; null when it has none.
 * @param discipline - Its discipline, for the pictogram.
 * @param size - `sm` (40 px) or `md` (48 px).
 * @param alt - The description of the photo; empty by default.
 */
export function ProductThumb({
  sku,
  slug,
  imagePath,
  discipline,
  size = 'sm',
  alt = '',
}: Readonly<ProductThumbProps>) {
  const [index, setIndex] = useState<ThumbIndex | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const wantsIndex =
    imagePath === undefined && (sku !== undefined || slug !== undefined);

  useEffect(() => {
    if (!wantsIndex) return;
    let current = true;
    void loadThumbs().then((loaded) => {
      if (current) setIndex(loaded);
    });
    return () => {
      current = false;
    };
  }, [wantsIndex]);

  const entry = index === null ? undefined : thumbOf(index, { sku, slug });
  const path = imagePath === undefined ? (entry?.path ?? null) : imagePath;
  const box = SIZES[size];
  // P: a blob of the API by its digest. E: the browser could not load that one.
  if (path !== null && MEDIA_PATH.test(path) && failed !== path) {
    return (
      <img
        src={`${MEDIA_ORIGIN}${path}`}
        alt={alt}
        width={box.px}
        height={box.px}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(path)}
        className={`${box.box} shrink-0 rounded-md bg-marfil object-cover`}
      />
    );
  }
  const shown = discipline ?? entry?.discipline ?? '';
  return (
    <span
      className={`${box.box} inline-flex shrink-0 items-center justify-center rounded-md bg-petroleo text-marfil`}
    >
      {isDiscipline(shown) ? (
        <DisciplineIcon discipline={shown} size={box.icon} />
      ) : (
        <Mountain aria-hidden="true" size={box.icon} strokeWidth={1.5} />
      )}
      {alt !== '' && <span className="sr-only">{alt}</span>}
    </span>
  );
}

/**
 * A product named with its thumbnail beside it (FC 105 F3): the box first, then what the screen
 * says of the product, on one line that wraps the text and never the box. A table's search still
 * reads only the text.
 *
 * @param children - What the screen says of the product: its SKU, its name, or both.
 * @param props - The thumbnail's product, as {@link ProductThumb} takes it.
 */
export function WithThumb({
  children,
  ...props
}: Readonly<ProductThumbProps & { children: ReactNode }>) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <ProductThumb {...props} />
      <span className="min-w-0">{children}</span>
    </span>
  );
}
