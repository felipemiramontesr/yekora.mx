'use client';

import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Maximize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { Messages } from '@/app/i18n';
import type { Product } from '@/lib/api/catalogClient';
import { MEDIA_ORIGIN } from '@/lib/api/http';
import { MEDIA_DISPLAY_SIDE, MEDIA_THUMB_SIDE } from '@/lib/catalog/adminTypes';
import { fill } from '@/lib/catalog/format';
import { type Crop, WHOLE_CROP, zoomCrop } from '@/lib/catalog/imageCrop';
import { Button } from '../ui/Button';
import { ProductVisual } from './ProductVisual';
import { useCropGestures, ZOOM_STEP } from './useCropGestures';

/**
 * The srcset of a strip thumbnail: the 300 px version when the photo has one, else the page
 * photo of up to 800 px (a photo from before FC 117), each with its width descriptor.
 *
 * @param photo - The photo of the strip.
 * @returns The single-candidate srcset.
 */
function stripSource(photo: Product['images'][number]): string {
  const side =
    photo.thumbPath === undefined ? MEDIA_DISPLAY_SIDE : MEDIA_THUMB_SIDE;
  return `${MEDIA_ORIGIN}${photo.thumbPath ?? photo.path} ${side}w`;
}

/** Texts of the gallery (`catalog.product.gallery`). */
type GalleryTexts = Messages['catalog']['product']['gallery'];

/** One photo of the gallery, as the snapshot carries it. */
type GalleryImage = Product['images'][number];

/** Every photo served is a square: the frame of the viewer reads it as one of side 1. */
const SQUARE = { width: 1, height: 1 };

/** Zoom a double tap goes to, and back from. */
const DOUBLE_TAP_ZOOM = 2.5;

/** Longest pause between two taps of a double tap, in ms. */
const DOUBLE_TAP_MS = 300;

/** Least horizontal travel of a swipe, in pixels. */
const SWIPE_MIN = 40;

/**
 * The CSS that shows a frame of a square photo in a square box: the photo scaled by the zoom and
 * moved so the frame's corner sits at the box's corner (transform origin at the top left).
 *
 * @param crop - The frame.
 * @returns The transform.
 */
function frameTransform(crop: Crop): string {
  const room = (1 - 1 / crop.zoom) * 100;
  return `scale(${crop.zoom}) translate(${-room * crop.x}%, ${-room * crop.y}%)`;
}

/**
 * The viewer of one photo (FC 117 T2.5): a native `<dialog>`, so the focus stays inside and Escape
 * closes it. Its zoom version (up to 2000 px) is asked for only now, never with the page.
 */
function PhotoViewer({
  image,
  name,
  texts,
  onClose,
}: Readonly<{
  image: GalleryImage;
  name: string;
  texts: GalleryTexts;
  onClose: () => void;
}>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [crop, setCrop] = useState<Crop>(WHOLE_CROP);
  const lastTap = useRef(0);
  useCropGestures({
    view: frame,
    photo: SQUARE,
    setCrop,
    onTap: (fx, fy) => {
      const now = Date.now();
      const double = now - lastTap.current <= DOUBLE_TAP_MS;
      lastTap.current = double ? 0 : now;
      if (double)
        setCrop((current) =>
          current.zoom > 1
            ? WHOLE_CROP
            : zoomCrop(current, DOUBLE_TAP_ZOOM, SQUARE, { fx, fy })
        );
    },
  });

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const zoomBy = (factor: number) => () =>
    setCrop((current) => zoomCrop(current, factor, SQUARE));
  return (
    <dialog
      ref={dialog}
      aria-label={fill(texts.viewer, { name })}
      onClose={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-3xl flex-col gap-3 rounded-lg bg-marfil p-4 text-petroleo open:flex backdrop:bg-black/80"
    >
      <div
        ref={frame}
        role="application"
        aria-label={image.alt}
        className="relative aspect-square w-full cursor-grab touch-none overflow-hidden rounded-md bg-white active:cursor-grabbing"
      >
        <img
          src={`${MEDIA_ORIGIN}${image.zoomPath ?? image.path}`}
          alt={image.alt}
          width={2000}
          height={2000}
          draggable={false}
          style={{
            transform: frameTransform(crop),
            transformOrigin: '0 0',
          }}
          className="size-full object-contain"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          icon={ZoomIn}
          type="button"
          size="sm"
          onClick={zoomBy(ZOOM_STEP)}
        >
          {texts.zoomIn}
        </Button>
        <Button
          icon={ZoomOut}
          type="button"
          size="sm"
          onClick={zoomBy(1 / ZOOM_STEP)}
        >
          {texts.zoomOut}
        </Button>
        <Button
          icon={RotateCcw}
          type="button"
          size="sm"
          onClick={() => setCrop(WHOLE_CROP)}
        >
          {texts.reset}
        </Button>
        <Button
          icon={X}
          type="button"
          size="sm"
          variant="primary"
          onClick={() => dialog.current?.close()}
          className="ms-auto"
        >
          {texts.close}
        </Button>
      </div>
    </dialog>
  );
}

/**
 * Browsing a gallery without buttons: a horizontal swipe on the photo (the page still scrolls up
 * and down) and the arrow keys anywhere in the gallery, except inside the open viewer. Native
 * listeners, as the photo and the gallery are no controls of their own.
 *
 * @param gallery - The whole gallery, for the keys.
 * @param stage - The photo, for the swipe.
 * @param total - How many photos it has; with one, nothing listens.
 * @param setCurrent - Changes the photo shown.
 */
function useBrowsing(
  gallery: RefObject<HTMLElement | null>,
  stage: RefObject<HTMLElement | null>,
  total: number,
  setCurrent: Dispatch<SetStateAction<number>>
): void {
  useEffect(() => {
    const keys = gallery.current;
    const photo = stage.current;
    if (keys === null || photo === null || total < 2) return;
    const step = (by: number) => setCurrent((at) => (at + by + total) % total);
    let start: { x: number; y: number } | null = null;
    const down = (event: PointerEvent) => {
      start = { x: event.clientX, y: event.clientY };
    };
    const up = (event: PointerEvent) => {
      if (start === null) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      start = null;
      if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy))
        step(dx < 0 ? 1 : -1);
    };
    const key = (event: KeyboardEvent) => {
      if ((event.target as Element).closest('dialog')) return;
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    };
    photo.addEventListener('pointerdown', down);
    photo.addEventListener('pointerup', up);
    keys.addEventListener('keydown', key);
    return () => {
      photo.removeEventListener('pointerdown', down);
      photo.removeEventListener('pointerup', up);
      keys.removeEventListener('keydown', key);
    };
  }, [gallery, stage, total, setCurrent]);
}

/**
 * The photos of a product page (FC 117): the first one in the HTML of the page, in a fixed square
 * box, so it is the largest paint and moves nothing; with two or more, a strip of 300 px
 * thumbnails loaded lazily, «Anterior» and «Siguiente», a counter, a swipe that keeps the page
 * scrolling up and down, and the arrow keys. «Ampliar» opens the viewer, which alone asks for the
 * large version. Without photos, the pictogram of the discipline.
 *
 * @param images - The photos, the primary one first.
 * @param discipline - Discipline slug, for the pictogram.
 * @param name - The product, to name the viewer.
 * @param texts - `catalog.product.gallery`.
 */
export function ProductGallery({
  images,
  discipline,
  name,
  texts,
}: Readonly<{
  images: readonly GalleryImage[];
  discipline: string;
  name: string;
  texts: GalleryTexts;
}>) {
  const [current, setCurrent] = useState(0);
  const [open, setOpen] = useState(false);
  const gallery = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const total = images.length;
  useBrowsing(gallery, stage, total, setCurrent);
  const image = images[current];
  if (image === undefined)
    return <ProductVisual image={null} discipline={discipline} />;

  const step = (by: number) => setCurrent((at) => (at + by + total) % total);
  const several = total > 1;
  return (
    <div ref={gallery} className="flex flex-col gap-3">
      <div ref={stage} className="touch-pan-y">
        <ProductVisual
          key={image.path}
          image={image}
          discipline={discipline}
          loading="eager"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          icon={Maximize2}
          type="button"
          size="sm"
          onClick={() => setOpen(true)}
        >
          {texts.open}
        </Button>
        {several && (
          <>
            <Button
              icon={ChevronLeft}
              type="button"
              size="sm"
              variant="ghost"
              aria-label={texts.previous}
              onClick={() => step(-1)}
            />
            <output aria-live="polite" className="text-sm">
              {fill(texts.counter, {
                current: String(current + 1),
                total: String(total),
              })}
            </output>
            <Button
              icon={ChevronRight}
              type="button"
              size="sm"
              variant="ghost"
              aria-label={texts.next}
              onClick={() => step(1)}
            />
          </>
        )}
      </div>
      {several && (
        <ul className="flex flex-wrap gap-2">
          {images.map((photo, index) => (
            <li key={photo.path}>
              <Button
                icon={ImageIcon}
                type="button"
                variant="ghost"
                aria-label={fill(texts.show, { number: String(index + 1) })}
                aria-current={index === current ? 'true' : undefined}
                onClick={() => setCurrent(index)}
                className="flex-col gap-0.5 p-1"
              >
                <img
                  src={`${MEDIA_ORIGIN}${photo.thumbPath ?? photo.path}`}
                  // FC 117 F1: the strip shows the 300 px thumbnail in a 72 px box; the
                  // srcset says so, so the browser (and Lighthouse) knows it was chosen.
                  srcSet={stripSource(photo)}
                  sizes="72px"
                  alt=""
                  width={72}
                  height={72}
                  loading="lazy"
                  decoding="async"
                  className="size-18 rounded-md object-cover"
                />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <PhotoViewer
          image={image}
          name={name}
          texts={texts}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
