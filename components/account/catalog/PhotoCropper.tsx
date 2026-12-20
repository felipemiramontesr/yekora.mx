'use client';

import { Image, Link2, Upload, X } from 'lucide-react';
import { type ChangeEvent, useEffect, useId, useRef, useState } from 'react';
import {
  fetchSupplierMedia,
  listSupplierPhotos,
  uploadMedia,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import {
  canvasBlob,
  type Crop,
  drawSquare,
  openImage,
  OUTPUT_WIDTHS,
} from '@/lib/catalog/imageCrop';
import { Field } from '../../ui/Field';
import {
  type CatalogTexts,
  catalogFailureText,
  linkFailureText,
} from './catalogTexts';
import { Button } from '../../ui/Button';

/** Side of the live preview, in pixels. */
const PREVIEW_SIDE = 240;

/** The whole photo, centred, with no zoom. */
const WHOLE: Crop = { zoom: 1, x: 0.5, y: 0.5 };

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

/**
 * The modal that crops and uploads one photo (FC 029 F3, T1.2 D): the administrator chooses a
 * file, or brings a photo from a link (FC 115), picks a square with a zoom and a position, sees it in a preview, picks one of the three
 * widths and uploads it. The Canvas does the resize in the browser; the API checks the type, the
 * size and the width again. Sliders and a select, not dragging, so the keyboard reaches
 * everything.
 *
 * @param texts - `account.catalog` texts.
 * @param onUploaded - Called with the digest the API stored the photo under.
 * @param onCancel - Called to close the panel without a photo.
 */
export function PhotoCropper({
  texts,
  onUploaded,
  onCancel,
}: Readonly<{
  texts: CatalogTexts;
  onUploaded: (sha256: string) => void;
  onCancel: () => void;
}>) {
  const t = texts.media;
  const base = useId();
  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [crop, setCrop] = useState<Crop>(WHOLE);
  const [width, setWidth] = useState<(typeof OUTPUT_WIDTHS)[number]>(1200);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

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
    setCrop(WHOLE);
    setImage(opened);
  }

  async function upload(photo: ImageBitmap) {
    setBusy(true);
    setError(null);
    const canvas = document.createElement('canvas');
    const drawn = drawSquare(canvas, photo, crop, width);
    const blob = drawn ? await canvasBlob(canvas) : null;
    const result = blob ? await uploadMedia(blob) : null;
    setBusy(false);
    if (result?.ok) onUploaded(result.data.sha256);
    else
      setError(result ? catalogFailureText(texts, result.reason) : t.prepare);
  }

  /** One slider of the crop. */
  const slider = (
    label: string,
    field: keyof Crop,
    min: number,
    max: number,
    step: number
  ) => (
    <label className="flex flex-col gap-1">
      {label}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={crop[field]}
        onChange={(event) =>
          setCrop({ ...crop, [field]: Number(event.target.value) })
        }
      />
    </label>
  );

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
          <figure className="flex flex-col gap-1">
            <canvas
              ref={preview}
              width={PREVIEW_SIDE}
              height={PREVIEW_SIDE}
              className="size-60 rounded-md border border-petroleo/30"
            />
            <figcaption className="text-sm">{t.preview}</figcaption>
          </figure>
          {slider(t.zoom, 'zoom', 1, 4, 0.05)}
          {slider(t.horizontal, 'x', 0, 1, 0.01)}
          {slider(t.vertical, 'y', 0, 1, 0.01)}
          <Field
            id={`${base}-size`}
            label={t.size}
            {...t.fields.size}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <select
                {...control}
                value={width}
                onChange={(event) =>
                  setWidth(Number(event.target.value) as typeof width)
                }
                className="min-h-11 rounded-md border border-petroleo/30 bg-white px-3"
              >
                {OUTPUT_WIDTHS.map((option) => (
                  <option key={option} value={option}>
                    {t.sizes[String(option) as keyof typeof t.sizes]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button
            icon={Upload}
            type="button"
            disabled={busy}
            onClick={() => void upload(image)}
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
