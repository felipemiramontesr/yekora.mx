'use client';

import { Upload, X } from 'lucide-react';
import { type ChangeEvent, useEffect, useId, useRef, useState } from 'react';
import { uploadMedia } from '@/lib/api/catalogAdminClient';
import {
  canvasBlob,
  type Crop,
  drawSquare,
  openImage,
  OUTPUT_WIDTHS,
} from '@/lib/catalog/imageCrop';
import { Field } from '../../ui/Field';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { Button } from '../../ui/Button';

/** Side of the live preview, in pixels. */
const PREVIEW_SIDE = 240;

/** The whole photo, centred, with no zoom. */
const WHOLE: Crop = { zoom: 1, x: 0.5, y: 0.5 };

/**
 * The modal that crops and uploads one photo (FC 029 F3, T1.2 D): the administrator chooses a
 * file, picks a square with a zoom and a position, sees it in a preview, picks one of the three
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
    if (!file) return;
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
