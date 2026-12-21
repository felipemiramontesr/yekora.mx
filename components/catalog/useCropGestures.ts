'use client';

import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
} from 'react';
import {
  centerCropAt,
  type Crop,
  panCrop,
  type PhotoSize,
  WHOLE_CROP,
  zoomCrop,
} from '@/lib/catalog/imageCrop';

/** Zoom of one wheel notch, one key press or one button. */
export const ZOOM_STEP = 1.25;

/** Move of one arrow key, as a share of the view. */
const KEY_STEP = 0.1;

/** Most a pointer may travel and still be a tap, in pixels (WCAG 2.5.7). */
const TAP_SLOP = 4;

/** A pointer on the view: where it is and where it went down. */
interface Pointer {
  x: number;
  y: number;
  startX: number;
  startY: number;
}

/** What {@link useCropGestures} needs. */
interface CropGestureOptions {
  /** The square view the photo is framed in. */
  view: RefObject<HTMLElement | null>;
  /** Size of the photo, or null while there is none. */
  photo: PhotoSize | null;
  /** Changes the frame. */
  setCrop: Dispatch<SetStateAction<Crop>>;
  /** A tap at a point of the view, as shares of its side, on the photo framed. */
  onTap: (fx: number, fy: number, photo: PhotoSize) => void;
}

/** A point of the view as shares of its side. */
function shareOf(view: HTMLElement, x: number, y: number) {
  const box = view.getBoundingClientRect();
  return { fx: (x - box.left) / box.width, fy: (y - box.top) / box.height };
}

/** What each arrow does: it shows more of that side, as the photo moves the other way. */
const ARROW_MOVES: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [KEY_STEP, 0],
  ArrowRight: [-KEY_STEP, 0],
  ArrowUp: [0, KEY_STEP],
  ArrowDown: [0, -KEY_STEP],
};

/** Every key the frame answers to. */
const FRAME_KEYS = new Set([...Object.keys(ARROW_MOVES), '+', '=', '-', '0']);

/**
 * The keys of the frame (WCAG 2.1.1): arrows move, + and = zoom in, - zooms out, 0 resets. Only
 * called with one of {@link FRAME_KEYS}.
 */
function keyedCrop(key: string, crop: Crop, photo: PhotoSize): Crop {
  const move = ARROW_MOVES[key];
  if (move) return panCrop(crop, move[0], move[1], photo);
  if (key === '+' || key === '=') return zoomCrop(crop, ZOOM_STEP, photo);
  if (key === '-') return zoomCrop(crop, 1 / ZOOM_STEP, photo);
  return WHOLE_CROP;
}

/**
 * Everything one view listens to, bound to its photo: a pointer drags, two pinch, the wheel zooms
 * under the pointer, a tap is handed over and the keyboard does it all.
 */
function frameListeners(
  element: HTMLElement,
  photo: PhotoSize,
  setCrop: Dispatch<SetStateAction<Crop>>,
  tap: (fx: number, fy: number, photo: PhotoSize) => void
) {
  const pointers = new Map<number, Pointer>();

  function pinch(event: PointerEvent, before: Pointer, other: Pointer) {
    const apart = (x: number, y: number) =>
      Math.hypot(x - other.x, y - other.y);
    const was = apart(before.x, before.y);
    if (was === 0) return;
    const focus = shareOf(
      element,
      (event.clientX + other.x) / 2,
      (event.clientY + other.y) / 2
    );
    const factor = apart(event.clientX, event.clientY) / was;
    setCrop((crop) => zoomCrop(crop, factor, photo, focus));
  }

  return {
    pointerdown(event: PointerEvent) {
      element.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        startX: event.clientX,
        startY: event.clientY,
      });
    },
    pointermove(event: PointerEvent) {
      const before = pointers.get(event.pointerId);
      if (before === undefined) return;
      const other = [...pointers].find(([id]) => id !== event.pointerId);
      pointers.set(event.pointerId, {
        ...before,
        x: event.clientX,
        y: event.clientY,
      });
      if (other) {
        pinch(event, before, other[1]);
        return;
      }
      const side = element.getBoundingClientRect().width;
      const dx = (event.clientX - before.x) / side;
      const dy = (event.clientY - before.y) / side;
      setCrop((crop) => panCrop(crop, dx, dy, photo));
    },
    pointerup(event: PointerEvent) {
      const pointer = pointers.get(event.pointerId);
      pointers.delete(event.pointerId);
      if (pointer === undefined || pointers.size > 0) return;
      const travelled = Math.hypot(
        event.clientX - pointer.startX,
        event.clientY - pointer.startY
      );
      if (travelled > TAP_SLOP) return;
      const { fx, fy } = shareOf(element, event.clientX, event.clientY);
      tap(fx, fy, photo);
    },
    pointercancel(event: PointerEvent) {
      pointers.delete(event.pointerId);
    },
    wheel(event: WheelEvent) {
      event.preventDefault();
      const focus = shareOf(element, event.clientX, event.clientY);
      const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
      setCrop((crop) => zoomCrop(crop, factor, photo, focus));
    },
    keydown(event: KeyboardEvent) {
      if (!FRAME_KEYS.has(event.key)) return;
      event.preventDefault();
      setCrop((crop) => keyedCrop(event.key, crop, photo));
    },
  };
}

/**
 * The gestures that frame a photo in a square view (FC 117 T2.3), shared by the cropper of the
 * backoffice and the viewer of the store: one pointer drags the photo, two pinch it, the wheel
 * zooms it under the pointer, a tap (a pointer that travelled at most 4 px) is handed over, and
 * the keyboard does it all (the view takes the focus). The listeners are native: React's wheel is
 * passive and could not keep the page still, and the view is no button. The view takes
 * `touch-action: none` itself, so the page around it still scrolls.
 *
 * @param view - The square view the photo is framed in.
 * @param photo - Size of the photo, or null while there is none.
 * @param setCrop - Changes the frame.
 * @param onTap - What a tap does, at a point of the view as shares of its side.
 */
export function useCropGestures({
  view,
  photo,
  setCrop,
  onTap,
}: CropGestureOptions): void {
  // The latest tap handler, read when a tap happens, so the listeners stay bound once per photo.
  const tap = useRef(onTap);
  useEffect(() => {
    tap.current = onTap;
  }, [onTap]);

  useEffect(() => {
    const element = view.current;
    if (element === null || photo === null) return;
    element.tabIndex = 0;
    const listeners = Object.entries(
      frameListeners(element, photo, setCrop, (fx, fy, framed) =>
        tap.current(fx, fy, framed)
      )
    ) as [string, EventListener][];
    for (const [type, listener] of listeners)
      element.addEventListener(type, listener, { passive: false });
    return () => {
      for (const [type, listener] of listeners)
        element.removeEventListener(type, listener);
    };
  }, [view, photo, setCrop]);
}

/**
 * The frame centred on a tapped point: what a tap does in the cropper.
 *
 * @param setCrop - Changes the frame.
 * @returns The tap handler.
 */
export function centerOnTap(setCrop: Dispatch<SetStateAction<Crop>>) {
  return (fx: number, fy: number, photo: PhotoSize) =>
    setCrop((crop) => centerCropAt(crop, fx, fy, photo));
}
