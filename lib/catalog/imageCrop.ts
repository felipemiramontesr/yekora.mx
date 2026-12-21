/**
 * The square crop of a product photo, in the browser (FC 029 F3; FC 117 B1): the administrator
 * frames a region of the photo with a zoom and a position, and the Canvas draws from that one
 * frame up to three sizes the store serves: a 300 px thumbnail for cards and strips, the page
 * photo up to 800 px and the zoom of the viewer up to 2000 px. Nothing is ever enlarged: each
 * size is at most the side the frame really holds (T1.2). No native dependency:
 * `createImageBitmap` reads the file, a 2D canvas draws the square and `toBlob` encodes it, WebP
 * first and JPEG where the browser cannot encode WebP.
 *
 * The framing functions are pure and shared by the cropper and the public viewer (T0.2).
 *
 * @module
 */

import {
  MAX_MEDIA_BYTES,
  MEDIA_DISPLAY_SIDE,
  MEDIA_MAX_SIDE,
  MEDIA_MIN_SIDE,
  MEDIA_RECOMMENDED_SIDE,
  MEDIA_THUMB_SIDE,
} from './adminTypes';

/** Least zoom of a frame: 1 shows the largest square the photo holds. */
const MIN_CROP_ZOOM = 1;
/** Most zoom of a frame: a quarter of the side of that square. */
const MAX_CROP_ZOOM = 4;

/** Which part of the photo the square shows: a zoom from 1 up, and a position in 0…1. */
export interface Crop {
  /** 1 shows the largest square the photo holds; 2 shows half of its side. */
  zoom: number;
  /** 0 is the left edge of the photo, 1 the right edge. */
  x: number;
  /** 0 is the top edge of the photo, 1 the bottom edge. */
  y: number;
}

/** The whole photo, centred, with no zoom. */
export const WHOLE_CROP: Crop = { zoom: 1, x: 0.5, y: 0.5 };

/** The size of a photo in pixels. */
export interface PhotoSize {
  width: number;
  height: number;
}

/** A number within bounds; anything not finite falls back. */
const within = (value: number, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/**
 * A frame kept inside its bounds: zoom in [1, 4], position in [0, 1] (T2.3).
 *
 * @param crop - Any frame, even one a gesture pushed too far.
 * @returns The nearest frame within bounds.
 */
function clampCrop(crop: Crop): Crop {
  return {
    zoom: within(crop.zoom, MIN_CROP_ZOOM, MAX_CROP_ZOOM, MIN_CROP_ZOOM),
    x: within(crop.x, 0, 1, 0.5),
    y: within(crop.y, 0, 1, 0.5),
  };
}

/**
 * The region of the photo a frame selects: always a square inside the photo.
 *
 * @param photo - Size of the photo.
 * @param crop - Zoom and position.
 * @returns Its top-left corner and its side, in photo pixels.
 */
function squareOf(
  photo: PhotoSize,
  crop: Crop
): { sx: number; sy: number; side: number } {
  const side = Math.min(photo.width, photo.height) / crop.zoom;
  return {
    sx: (photo.width - side) * crop.x,
    sy: (photo.height - side) * crop.y,
    side,
  };
}

/** The position (0…1) that puts the square's corner at `corner`, or the same when it cannot move. */
const positionOf = (corner: number, room: number, current: number) =>
  room > 0 ? corner / room : current;

/** The frame of a given zoom whose square starts at the corner (sx, sy). */
function frameAt(
  photo: PhotoSize,
  crop: Crop,
  zoom: number,
  corner: { sx: number; sy: number }
): Crop {
  const side = Math.min(photo.width, photo.height) / zoom;
  return clampCrop({
    zoom,
    x: positionOf(corner.sx, photo.width - side, crop.x),
    y: positionOf(corner.sy, photo.height - side, crop.y),
  });
}

/**
 * Moves the photo under the frame, as a drag or an arrow key does: the photo follows the pointer.
 *
 * @param crop - The frame.
 * @param dx - Horizontal move, as a share of the side of the view (0.1 is a tenth of it).
 * @param dy - Vertical move, as a share of the side of the view.
 * @param photo - Size of the photo.
 * @returns The frame moved, within bounds.
 */
export function panCrop(
  crop: Crop,
  dx: number,
  dy: number,
  photo: PhotoSize
): Crop {
  const { sx, sy, side } = squareOf(photo, crop);
  return frameAt(photo, crop, crop.zoom, {
    sx: sx - dx * side,
    sy: sy - dy * side,
  });
}

/** The middle of the view, where {@link zoomCrop} zooms when no point is given. */
const VIEW_MIDDLE: Readonly<{ fx: number; fy: number }> = { fx: 0.5, fy: 0.5 };

/**
 * Zooms the frame by a factor around a point of the view, which stays under the pointer.
 *
 * @param crop - The frame.
 * @param factor - Above 1 zooms in, below 1 zooms out.
 * @param photo - Size of the photo.
 * @param focus - The point of the view that stays put, as shares of its side; the middle by default.
 * @returns The frame zoomed, within bounds.
 */
export function zoomCrop(
  crop: Crop,
  factor: number,
  photo: PhotoSize,
  focus: Readonly<{ fx: number; fy: number }> = VIEW_MIDDLE
): Crop {
  const { sx, sy, side } = squareOf(photo, crop);
  const zoom = within(
    crop.zoom * factor,
    MIN_CROP_ZOOM,
    MAX_CROP_ZOOM,
    crop.zoom
  );
  const next = Math.min(photo.width, photo.height) / zoom;
  return frameAt(photo, crop, zoom, {
    sx: sx + focus.fx * (side - next),
    sy: sy + focus.fy * (side - next),
  });
}

/**
 * Centres the frame on a point of the view, as a tap does (WCAG 2.5.7: no drag needed).
 *
 * @param crop - The frame.
 * @param fx - Horizontal point, as a share of the side of the view.
 * @param fy - Vertical point, as a share of the side of the view.
 * @param photo - Size of the photo.
 * @returns The frame centred there, within bounds.
 */
export function centerCropAt(
  crop: Crop,
  fx: number,
  fy: number,
  photo: PhotoSize
): Crop {
  return panCrop(crop, 0.5 - fx, 0.5 - fy, photo);
}

/**
 * The side of the square a frame takes from the photo, in photo pixels (T1.2).
 *
 * @param photo - Size of the photo.
 * @param crop - Zoom and position.
 * @returns The side; no size drawn from it may be larger.
 */
export function cropSourceSide(photo: PhotoSize, crop: Crop): number {
  return Math.min(photo.width, photo.height) / crop.zoom;
}

/** The three sizes of a photo (FC 117 B1): thumbnail, page and viewer. */
const PROFILES = new Set([
  MEDIA_THUMB_SIDE,
  MEDIA_DISPLAY_SIDE,
  MEDIA_MAX_SIDE,
]);

/** What one size of a frame may be (T1.2). */
interface CropOutputFacts {
  photoWidth: number;
  photoHeight: number;
  zoom: number;
  /** The cap of the size: 300, 800 or 2000. */
  profileMax: number;
  /** The side to draw. */
  outputSide: number;
}

/** The verdict of {@link judgeCropOutput}. */
type CropOutputVerdict =
  | 'CROP_OUTPUT_ALLOWED'
  | 'CROP_UPSCALE_FORBIDDEN'
  | 'CROP_BELOW_MIN_SIDE'
  | 'CROP_INPUT_INVALID';

const positive = (value: number) => Number.isFinite(value) && value > 0;

/**
 * T1.2 · CropNoUpscaleGate(I, M, N) over one size of a frame: valid inputs (I), a frame of at
 * least 300 px (M), and a side no larger than its cap nor than the frame itself (N).
 *
 * @param facts - The photo, the zoom, the cap and the side to draw.
 * @returns `CROP_OUTPUT_ALLOWED` only when I ∧ M ∧ N; otherwise the first input that fails.
 */
export function judgeCropOutput(facts: CropOutputFacts): CropOutputVerdict {
  const { photoWidth, photoHeight, zoom, profileMax, outputSide } = facts;
  const valid =
    positive(photoWidth) &&
    positive(photoHeight) &&
    positive(outputSide) &&
    zoom >= MIN_CROP_ZOOM &&
    zoom <= MAX_CROP_ZOOM &&
    PROFILES.has(profileMax);
  if (!valid) return 'CROP_INPUT_INVALID';
  const source = Math.min(photoWidth, photoHeight) / zoom;
  if (source < MEDIA_MIN_SIDE) return 'CROP_BELOW_MIN_SIDE';
  return outputSide <= Math.min(profileMax, Math.floor(source))
    ? 'CROP_OUTPUT_ALLOWED'
    : 'CROP_UPSCALE_FORBIDDEN';
}

/** The sizes to draw from a frame; a size equal to the page photo is not drawn twice. */
export interface CropVariantPlan {
  /** Side the frame really holds, rounded down. */
  sourceSide: number;
  /** The page photo: up to 800 px. */
  displaySide: number;
  /** The 300 px thumbnail, or null when the page photo is already that small. */
  thumbSide: number | null;
  /** The zoom of the viewer, up to 2000 px, or null when it would be the page photo again. */
  zoomSide: number | null;
  /** Below 1200 px the photo is kept, with a notice (T2.2). */
  lowResolution: boolean;
}

/**
 * The sizes a frame gives (FC 117 B1, T2.2): a frame larger than 800 px gives all three; a smaller
 * one gives the page photo, and the thumbnail when it is larger than 300 px. None is ever larger
 * than the frame, and each passes {@link judgeCropOutput}.
 *
 * @param photo - Size of the photo.
 * @param crop - Zoom and position.
 * @returns The plan, or null when the frame is below 300 px or the inputs are not valid.
 */
export function cropVariantPlan(
  photo: PhotoSize,
  crop: Crop
): CropVariantPlan | null {
  const sourceSide = Math.floor(cropSourceSide(photo, crop));
  const displaySide = Math.min(MEDIA_DISPLAY_SIDE, sourceSide);
  const zoomSide = Math.min(MEDIA_MAX_SIDE, sourceSide);
  const allowed = (
    [
      [MEDIA_THUMB_SIDE, MEDIA_THUMB_SIDE],
      [MEDIA_DISPLAY_SIDE, displaySide],
      [MEDIA_MAX_SIDE, zoomSide],
    ] as const
  ).every(
    ([profileMax, outputSide]) =>
      judgeCropOutput({
        photoWidth: photo.width,
        photoHeight: photo.height,
        zoom: crop.zoom,
        profileMax,
        outputSide,
      }) === 'CROP_OUTPUT_ALLOWED'
  );
  if (!allowed) return null;
  return {
    sourceSide,
    displaySide,
    thumbSide: displaySide > MEDIA_THUMB_SIDE ? MEDIA_THUMB_SIDE : null,
    zoomSide: zoomSide > displaySide ? zoomSide : null,
    lowResolution: sourceSide < MEDIA_RECOMMENDED_SIDE,
  };
}

/**
 * The sides to try for the zoom of the viewer, largest first: when one weighs more than the API
 * takes, a smaller step (1600, then 1200) is tried, always above the page photo (T2.2).
 *
 * @param zoomSide - The zoom the plan asks for.
 * @param displaySide - The page photo.
 * @returns The sides to try, in order.
 */
export function zoomSteps(zoomSide: number, displaySide: number): number[] {
  return [zoomSide, 1600, 1200].filter(
    (side, index, all) =>
      side <= zoomSide && side > displaySide && all.indexOf(side) === index
  );
}

/**
 * Reads a file, or a photo brought from a link (FC 115), as an image. Neither is trusted: anything
 * the browser cannot decode is null.
 *
 * @param file - What the administrator chose.
 * @returns The decoded image, or null.
 */
export async function openImage(file: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file);
  } catch {
    return null;
  }
}

/**
 * Draws a frame of the photo on a canvas, resized to a square of `size` pixels, over white so a
 * transparent PNG does not turn black in a JPEG.
 *
 * @param canvas - The canvas to draw on; its size is set here.
 * @param image - The decoded photo.
 * @param crop - Zoom and position.
 * @param size - Side of the square in pixels.
 * @returns False when the browser gives no 2D context.
 */
export function drawSquare(
  canvas: HTMLCanvasElement,
  image: ImageBitmap,
  crop: Crop,
  size: number
): boolean {
  const context = canvas.getContext('2d');
  if (context === null) return false;
  const { sx, sy, side } = squareOf(image, crop);
  canvas.width = size;
  canvas.height = size;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, size, size);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, sx, sy, side, side, 0, 0, size, size);
  return true;
}

/** `toBlob` as a promise. */
const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });

/**
 * Encodes a canvas as WebP, or as JPEG when the browser answers with another type (an older
 * Safari cannot encode WebP and returns PNG).
 *
 * @param canvas - A canvas already drawn.
 * @returns The encoded image, or null when the browser could not encode it.
 */
async function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const webp = await encode(canvas, 'image/webp', 0.85);
  return webp?.type === 'image/webp' ? webp : encode(canvas, 'image/jpeg', 0.9);
}

/**
 * One size of a frame, encoded.
 *
 * @param image - The decoded photo.
 * @param crop - Zoom and position.
 * @param side - Side of the square.
 * @returns The image, or null when the browser could not draw or encode it.
 */
export async function renderSquare(
  image: ImageBitmap,
  crop: Crop,
  side: number
): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  return drawSquare(canvas, image, crop, side) ? canvasBlob(canvas) : null;
}

/**
 * The zoom of the viewer that the API takes: the first step of {@link zoomSteps} under 2 MB.
 *
 * @param image - The decoded photo.
 * @param crop - Zoom and position.
 * @param sides - The sides still to try, largest first.
 * @returns The image and its side, or null when none fits (the photo then has no zoom).
 */
export async function renderZoom(
  image: ImageBitmap,
  crop: Crop,
  sides: readonly number[]
): Promise<{ blob: Blob; side: number } | null> {
  const [side, ...rest] = sides;
  if (side === undefined) return null;
  const blob = await renderSquare(image, crop, side);
  if (blob === null) return null;
  return blob.size <= MAX_MEDIA_BYTES
    ? { blob, side }
    : renderZoom(image, crop, rest);
}
