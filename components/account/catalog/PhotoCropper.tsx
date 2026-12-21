'use client';

import {
  Crosshair,
  Image,
  Link2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { type ChangeEvent, useEffect, useId, useRef, useState } from 'react';
import {
  fetchSupplierMedia,
  listSupplierPhotos,
  uploadMedia,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import { MEDIA_THUMB_SIDE } from '@/lib/catalog/adminTypes';
import {
  type Crop,
  cropSourceSide,
  type CropVariantPlan,
  cropVariantPlan,
  drawSquare,
  judgeCropOutput,
  openImage,
  renderSquare,
  renderZoom,
  WHOLE_CROP,
  zoomCrop,
  zoomSteps,
} from '@/lib/catalog/imageCrop';
import {
  centerOnTap,
  useCropGestures,
  ZOOM_STEP,
} from '../../catalog/useCropGestures';
import { Field } from '../../ui/Field';
import {
  type CatalogTexts,
  catalogFailureText,
  linkFailureText,
} from './catalogTexts';
import { Button } from '../../ui/Button';

/** Side of the frame, in pixels: the canvas never grows past it (T2.3). */
const PREVIEW_SIDE = 320;

/** Pause before asking again for a thumbnail the API had no room for. */
const RETRY_MS = 400;

/** A photo a link offers. */
interface LinkPhoto {
  url: string;
  alt: string | null;
}

/** One search of a link: the object URLs it made, to free them when it is dropped. */
interface Batch {
  urls: string[];
}

/** One thumbnail; when the API is busy, it is asked for once more after a moment. */
async function thumbnailOf(url: string) {
  const first = await fetchSupplierMedia(url, true);
  if (first.ok || first.reason !== 'rate_limited') return first;
  await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  return fetchSupplierMedia(url, true);
}

/**
 * «Traer desde un enlace» (FC 115, K-118): the administrator pastes the direct link of an image,
 * or of a Shopify product. One photo opens at once; several are shown to choose from, their
 * thumbnails brought two at a time. A thumbnail that does not come leaves a button with its
 * number, so the photo can still be chosen. Everything goes through the API: the browser never
 * asks another site, and only the crop is ever stored, never the link.
 *
 * @param texts - `account.catalog` texts.
 * @param onPhoto - Called with the photo brought.
 * @param onError - Called with the sentence to show, or null to clear it.
 */
function PhotoFromLink({
  texts,
  onPhoto,
  onError,
}: Readonly<{
  texts: CatalogTexts;
  onPhoto: (photo: Blob) => Promise<void>;
  onError: (message: string | null) => void;
}>) {
  const t = texts.media;
  const base = useId();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState<LinkPhoto[]>([]);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const batch = useRef<Batch>({ urls: [] });

  /** Drops the current search: what is still on its way is ignored and its images are freed. */
  function restart(): Batch {
    for (const url of batch.current.urls) URL.revokeObjectURL(url);
    batch.current = { urls: [] };
    return batch.current;
  }

  useEffect(
    () => () => {
      restart();
    },
    []
  );

  function change(value: string) {
    restart();
    setLink(value);
    setBusy(false);
    setPhotos([]);
    setThumbnails({});
  }

  /** Brings the thumbnails of every second photo, one after another. */
  async function bringEverySecond(
    found: readonly LinkPhoto[],
    index: number,
    mine: Batch
  ): Promise<void> {
    if (index >= found.length) return;
    const { url } = found[index];
    const result = await thumbnailOf(url);
    if (batch.current !== mine) return;
    if (result.ok) {
      const src = URL.createObjectURL(result.data);
      mine.urls.push(src);
      setThumbnails((current) => ({ ...current, [url]: src }));
    }
    await bringEverySecond(found, index + 2, mine);
  }

  /** Brings one photo whole and hands it over to be cropped. */
  async function open(url: string, mine: Batch) {
    setBusy(true);
    onError(null);
    const result = await fetchSupplierMedia(url);
    if (batch.current !== mine) return;
    if (result.ok) await onPhoto(result.data);
    else onError(linkFailureText(texts, result.reason));
    setBusy(false);
  }

  async function bring() {
    const mine = restart();
    setPhotos([]);
    setThumbnails({});
    setBusy(true);
    onError(null);
    const result = await listSupplierPhotos(link.trim());
    if (batch.current !== mine) return;
    if (!result.ok) {
      onError(linkFailureText(texts, result.reason));
      setBusy(false);
      return;
    }
    const found = result.data.photos;
    if (found.length === 1) {
      await open(found[0].url, mine);
      return;
    }
    setPhotos(found);
    setBusy(false);
    await Promise.all(
      [0, 1].map((start) => bringEverySecond(found, start, mine))
    );
  }

  const ready = !busy && link.trim() !== '';
  return (
    <>
      <Field
        id={`${base}-link`}
        label={t.link.label}
        {...t.fields.link}
        exampleLabel={texts.exampleLabel}
      >
        {(control) => (
          <input
            {...control}
            type="url"
            inputMode="url"
            autoComplete="off"
            value={link}
            onChange={(event) => change(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              // The panel may be open over the form of a product: Enter never submits that one.
              event.preventDefault();
              if (ready) void bring();
            }}
            className="min-h-11 rounded-md border border-petroleo/30 bg-white px-3"
          />
        )}
      </Field>
      <Button
        icon={Link2}
        type="button"
        disabled={!ready}
        onClick={() => void bring()}
        variant="secondary"
        className="self-start"
      >
        {busy ? t.link.bringing : t.link.bring}
      </Button>
      {photos.length > 0 && (
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-1">{t.link.choose}</legend>
          {photos.map((photo, index) => {
            const name = fill(t.link.photo, { number: String(index + 1) });
            const src = thumbnails[photo.url];
            return (
              <Button
                key={photo.url}
                icon={Image}
                size="sm"
                aria-label={photo.alt ? `${name}: ${photo.alt}` : name}
                disabled={busy}
                onClick={() => void open(photo.url, batch.current)}
                className="w-28 flex-wrap py-2"
              >
                {src && (
                  <img
                    src={src}
                    alt=""
                    className="order-first h-20 w-full object-contain"
                  />
                )}
                <span>{name}</span>
              </Button>
            );
          })}
        </fieldset>
      )}
    </>
  );
}

/** A photo as the crop panel hands it over: its digests and the side of its largest version. */
export interface UploadedPhoto {
  sha256: string;
  thumbSha256: string | null;
  zoomSha256: string | null;
  /** Side of the largest version: the zoom, else the page photo (T2.2). */
  width: number;
}

/** The versions of a frame, encoded: the page photo, and the thumbnail and zoom when the plan has them. */
interface Rendered {
  display: Blob | null;
  thumb: Blob | null;
  zoom: { blob: Blob; side: number } | null;
}

/** Draws every version a plan asks for, from the same frame (FC 117 B1). */
async function renderPlan(
  image: ImageBitmap,
  crop: Crop,
  plan: CropVariantPlan
): Promise<Rendered> {
  const [display, thumb, zoom] = await Promise.all([
    renderSquare(image, crop, plan.displaySide),
    plan.thumbSide === null ? null : renderSquare(image, crop, plan.thumbSide),
    plan.zoomSide === null
      ? null
      : renderZoom(image, crop, zoomSteps(plan.zoomSide, plan.displaySide)),
  ]);
  return { display, thumb, zoom };
}

/**
 * Uploads the versions of a frame, all at once. A version equal to the page photo is not drawn
 * (the plan leaves it out), so a small photo makes one or two uploads, a large one three.
 *
 * @returns The photo, or the reason of the first upload refused; null when one could not be drawn.
 */
async function uploadPlan(rendered: Rendered, plan: CropVariantPlan) {
  const { display, thumb, zoom } = rendered;
  if (display === null || (plan.thumbSide !== null && thumb === null))
    return null;
  const [main, small, large] = await Promise.all([
    uploadMedia(display),
    thumb === null ? null : uploadMedia(thumb),
    zoom === null ? null : uploadMedia(zoom.blob),
  ]);
  const refused = [main, small, large].find(
    (result) => result !== null && !result.ok
  );
  if (refused && !refused.ok)
    return { ok: false as const, reason: refused.reason };
  const digest = (result: typeof main | null) =>
    result?.ok ? result.data.sha256 : null;
  const photo: UploadedPhoto = {
    sha256: digest(main) as string,
    thumbSha256: digest(small),
    zoomSha256: digest(large),
    width: zoom?.side ?? plan.displaySide,
  };
  return { ok: true as const, photo };
}

/**
 * The modal that frames and uploads one photo (FC 029 F3; FC 117): the administrator chooses a
 * file, or brings a photo from a link (FC 115), and frames a square by dragging it, pinching it,
 * with the wheel, a tap that centres, the keyboard or the buttons «Acercar», «Alejar» and
 * «Centrar» (WCAG 2.2 AA). From that one frame the Canvas draws the thumbnail, the page photo and
 * the zoom of the viewer, never larger than the frame (T1.2), and uploads them; the API checks
 * each again. A frame under 300 px cannot be used; one under 1200 px can, with a notice.
 *
 * @param texts - `account.catalog` texts.
 * @param onUploaded - Called with the digests the API stored the versions under.
 * @param onCancel - Called to close the panel without a photo.
 */
export function PhotoCropper({
  texts,
  onUploaded,
  onCancel,
}: Readonly<{
  texts: CatalogTexts;
  onUploaded: (photo: UploadedPhoto) => void;
  onCancel: () => void;
}>) {
  const t = texts.media;
  const base = useId();
  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [crop, setCrop] = useState<Crop>(WHOLE_CROP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useCropGestures({
    view: frame,
    photo: image,
    setCrop,
    onTap: centerOnTap(setCrop),
  });

  // A native modal: the browser traps the focus inside, dims and blocks the page behind it, and
  // closes it with Escape (the `cancel` event below).
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    if (image && preview.current)
      drawSquare(preview.current, image, crop, PREVIEW_SIDE);
  }, [image, crop]);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) await show(file);
  }

  /** Opens a photo to crop it, wherever it came from. */
  async function show(file: Blob) {
    const opened = await openImage(file);
    setError(opened ? null : t.invalid);
    setCrop(WHOLE_CROP);
    setImage(opened);
  }

  async function upload(photo: ImageBitmap, plan: CropVariantPlan) {
    setBusy(true);
    setError(null);
    const result = await uploadPlan(await renderPlan(photo, crop, plan), plan);
    setBusy(false);
    if (result?.ok) onUploaded(result.photo);
    else
      setError(result ? catalogFailureText(texts, result.reason) : t.prepare);
  }

  const plan = image ? cropVariantPlan(image, crop) : null;
  // T1.2 M on the smallest version: a frame under 300 px gives no version at all.
  const belowMin =
    image !== null &&
    judgeCropOutput({
      photoWidth: image.width,
      photoHeight: image.height,
      zoom: crop.zoom,
      profileMax: MEDIA_THUMB_SIDE,
      outputSide: MEDIA_THUMB_SIDE,
    }) === 'CROP_BELOW_MIN_SIDE';
  const side = image ? String(Math.floor(cropSourceSide(image, crop))) : '';
  const zoomBy = (factor: number) => () =>
    image && setCrop((current) => zoomCrop(current, factor, image));
  return (
    <dialog
      ref={dialog}
      aria-label={t.cropTitle}
      onCancel={onCancel}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-xl flex-col gap-3 overflow-y-auto rounded-lg border border-petroleo/20 bg-marfil p-4 text-petroleo open:flex backdrop:bg-black/60"
    >
      <h3 className="text-lg font-semibold">{t.cropTitle}</h3>
      <Field
        id={`${base}-choose`}
        label={t.choose}
        {...t.fields.choose}
        exampleLabel={texts.exampleLabel}
      >
        {(control) => (
          <input
            {...control}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => void choose(event)}
          />
        )}
      </Field>
      <PhotoFromLink texts={texts} onPhoto={show} onError={setError} />
      {error && <output className="block text-red-800">{error}</output>}
      {image && (
        <>
          <figure className="flex flex-col gap-2">
            {/* The frame takes the gestures and the keys; the canvas inside only draws. */}
            <div
              ref={frame}
              role="application"
              aria-label={t.frame}
              aria-describedby={`${base}-help`}
              className="aspect-square w-full max-w-80 cursor-grab touch-none rounded-md border border-petroleo/30 active:cursor-grabbing"
            >
              <canvas
                ref={preview}
                width={PREVIEW_SIDE}
                height={PREVIEW_SIDE}
                className="size-full rounded-md"
              />
            </div>
            <figcaption id={`${base}-help`} className="text-sm">
              {t.cropHelp}
            </figcaption>
          </figure>
          <div className="flex flex-wrap gap-2">
            <Button
              icon={ZoomIn}
              type="button"
              size="sm"
              onClick={zoomBy(ZOOM_STEP)}
              variant="secondary"
            >
              {t.zoomIn}
            </Button>
            <Button
              icon={ZoomOut}
              type="button"
              size="sm"
              onClick={zoomBy(1 / ZOOM_STEP)}
              variant="secondary"
            >
              {t.zoomOut}
            </Button>
            <Button
              icon={Crosshair}
              type="button"
              size="sm"
              onClick={() =>
                setCrop((current) => ({ ...current, x: 0.5, y: 0.5 }))
              }
              variant="secondary"
            >
              {t.center}
            </Button>
          </div>
          {belowMin && (
            <output className="block text-red-800">
              {fill(t.tooSmall, { side })}
            </output>
          )}
          {plan?.lowResolution && (
            <output className="block">{fill(t.lowResolution, { side })}</output>
          )}
          <Button
            icon={Upload}
            type="button"
            disabled={busy || plan === null}
            onClick={() => plan && void upload(image, plan)}
            variant="primary"
            className="self-start"
          >
            {busy ? t.uploading : t.upload}
          </Button>
        </>
      )}
      <Button
        icon={X}
        type="button"
        onClick={onCancel}
        variant="link"
        className="self-start"
      >
        {t.cancel}
      </Button>
    </dialog>
  );
}
