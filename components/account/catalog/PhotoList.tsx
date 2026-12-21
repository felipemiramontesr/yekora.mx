'use client';

import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  ImagePlus,
  Star,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { API_URL } from '@/lib/api/http';
import {
  MAX_GALLERY_PHOTOS,
  MEDIA_RECOMMENDED_SIDE,
} from '@/lib/catalog/adminTypes';
import { fill } from '@/lib/catalog/format';
import { TextField } from '../../ui/TextField';
import type { CatalogTexts } from './catalogTexts';
import { PhotoCropper, type UploadedPhoto } from './PhotoCropper';
import { Button } from '../../ui/Button';
import { EmptyList } from '../../ui/DataTable';

/**
 * One photo of a gallery as the forms hold it: its digest, those of its versions (FC 117; null
 * for a photo saved before them), the side of its largest version when known, and its alt texts
 * as typed.
 */
export interface Photo {
  sha256: string;
  thumbSha256: string | null;
  zoomSha256: string | null;
  width?: number;
  altEs: string;
  altEn: string;
}

/** Fewest photos a product holds (FC 049): it is never without one. */
const MIN_PHOTOS = 1;

/**
 * Whether a list of photos is one the API accepts: from one to {@link MAX_GALLERY_PHOTOS}. The
 * forms keep their save button off outside it.
 *
 * @param photos - The photos as arranged.
 * @returns True when the count is in range.
 */
export function photosInRange(photos: readonly Photo[]): boolean {
  return photos.length >= MIN_PHOTOS && photos.length <= MAX_GALLERY_PHOTOS;
}

/**
 * The photos of a product as the API takes them: alt texts trimmed, empty ones as null.
 *
 * @param photos - The photos as arranged.
 * @returns The gallery to send, in order.
 */
export function imagesOf(photos: readonly Photo[]) {
  return photos.map((photo) => ({
    sha256: photo.sha256,
    thumbSha256: photo.thumbSha256,
    zoomSha256: photo.zoomSha256,
    altEs: photo.altEs.trim() || null,
    altEn: photo.altEn.trim() || null,
  }));
}

/**
 * A gallery with one photo moved to another place, the rest in their order (T2.4).
 *
 * @param photos - The photos as arranged.
 * @param from - Where the photo is.
 * @param to - Where it goes.
 * @returns The new arrangement; the same photos, none twice.
 */
function reorderPhotos<T>(photos: readonly T[], from: number, to: number): T[] {
  const next = [...photos];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * A gallery whose primary photo is the one at `index`: it goes first, the rest keep their order.
 *
 * @param photos - The photos as arranged.
 * @param index - The photo to make primary.
 * @returns The new arrangement.
 */
function makePrimaryPhoto<T>(photos: readonly T[], index: number): T[] {
  return reorderPhotos(photos, index, 0);
}

/**
 * The photos of a product, shared by the creation form and the gallery editor (FC 049 T2.3,
 * T2.4): the list in order (the first one primary) with an alt text in both languages for each,
 * dragged by its handle or moved with «Subir» and «Bajar» from the keyboard, made primary at once,
 * removed, and added through the crop panel (FC 117). A photo whose largest version is under
 * 1200 px says so. The list never goes below one photo nor above five: the buttons that would
 * leave the range are off.
 *
 * @param texts - `account.catalog` texts.
 * @param photos - The photos as arranged.
 * @param onChange - Called with the new arrangement.
 */
export function PhotoList({
  texts,
  photos,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  photos: readonly Photo[];
  onChange: (photos: Photo[]) => void;
}>) {
  const t = texts.media;
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const change = (index: number, patch: Partial<Photo>) =>
    onChange(
      photos.map((photo, at) => (at === index ? { ...photo, ...patch } : photo))
    );

  const [dragged, setDragged] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const move = (index: number, by: -1 | 1) =>
    onChange(reorderPhotos(photos, index, index + by));

  function drop(index: number) {
    if (dragged !== null && dragged !== index)
      onChange(reorderPhotos(photos, dragged, index));
    setDragged(null);
    setOver(null);
  }

  function added(photo: UploadedPhoto) {
    setAdding(false);
    if (photos.some((known) => known.sha256 === photo.sha256)) {
      setNote(t.duplicate);
      return;
    }
    setNote(null);
    onChange([...photos, { ...photo, altEs: '', altEn: '' }]);
  }

  const full = photos.length >= MAX_GALLERY_PHOTOS;
  return (
    <div className="flex flex-col gap-4">
      {note && <output className="block text-red-800">{note}</output>}
      {photos.length === 0 && (
        <EmptyList>
          <p>{t.empty}</p>
        </EmptyList>
      )}
      <ol className="flex flex-col gap-4">
        {photos.map((photo, index) => (
          <li
            key={photo.sha256}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(index);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(event) => {
              event.preventDefault();
              drop(index);
            }}
            className={`flex flex-wrap items-start gap-4 rounded-lg border p-3 ${
              over === index && dragged !== index
                ? 'border-2 border-dashed border-petroleo'
                : 'border-petroleo/20'
            }`}
          >
            <span
              draggable
              role="img"
              aria-label={fill(t.drag, { number: String(index + 1) })}
              title={fill(t.drag, { number: String(index + 1) })}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', String(index));
                setDragged(index);
              }}
              onDragEnd={() => {
                setDragged(null);
                setOver(null);
              }}
              className="tap-target cursor-grab self-center active:cursor-grabbing"
            >
              <GripVertical aria-hidden="true" size={20} />
            </span>
            <img
              src={`${API_URL}/v1/media/${photo.thumbSha256 ?? photo.sha256}`}
              alt={photo.altEs}
              width={120}
              height={120}
              className="size-30 rounded-md object-cover"
            />
            <div className="flex flex-col gap-2">
              {index === 0 && <strong>{t.primary}</strong>}
              {photo.width !== undefined &&
                photo.width < MEDIA_RECOMMENDED_SIDE && (
                  <p className="text-sm">
                    {fill(t.photoLowResolution, { side: String(photo.width) })}
                  </p>
                )}
              <TextField
                id={`photo-${photo.sha256}-alt-es`}
                label={t.altEs}
                {...t.fields.altEs}
                exampleLabel={texts.exampleLabel}
                input={{
                  value: photo.altEs,
                  maxLength: 255,
                  onChange: (event) =>
                    change(index, { altEs: event.target.value }),
                }}
              />
              <TextField
                id={`photo-${photo.sha256}-alt-en`}
                label={t.altEn}
                {...t.fields.altEn}
                exampleLabel={texts.exampleLabel}
                input={{
                  value: photo.altEn,
                  maxLength: 255,
                  onChange: (event) =>
                    change(index, { altEn: event.target.value }),
                }}
              />
              <div className="flex flex-wrap gap-3">
                {index > 0 && (
                  <Button
                    icon={Star}
                    type="button"
                    onClick={() => onChange(makePrimaryPhoto(photos, index))}
                    variant="link"
                  >
                    {t.makePrimary}
                  </Button>
                )}
                <Button
                  icon={ChevronUp}
                  type="button"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  variant="link"
                >
                  {t.moveUp}
                </Button>
                <Button
                  icon={ChevronDown}
                  type="button"
                  disabled={index === photos.length - 1}
                  onClick={() => move(index, 1)}
                  variant="link"
                >
                  {t.moveDown}
                </Button>
                <Button
                  icon={Trash2}
                  type="button"
                  disabled={photos.length <= MIN_PHOTOS}
                  onClick={() =>
                    onChange(photos.filter((_, at) => at !== index))
                  }
                  variant="link"
                >
                  {t.remove}
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {adding ? (
        <PhotoCropper
          texts={texts}
          onUploaded={added}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <Button
          icon={ImagePlus}
          type="button"
          disabled={full}
          onClick={() => setAdding(true)}
          variant="link"
          className="self-start"
        >
          {full ? t.full : t.addPhoto}
        </Button>
      )}
    </div>
  );
}
