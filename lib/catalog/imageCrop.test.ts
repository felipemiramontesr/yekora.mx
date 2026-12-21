import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  centerCropAt,
  cropSourceSide,
  cropVariantPlan,
  drawSquare,
  judgeCropOutput,
  openImage,
  panCrop,
  renderSquare,
  renderZoom,
  WHOLE_CROP,
  zoomCrop,
  zoomSteps,
} from './imageCrop';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A canvas whose 2D context records what is drawn on it. */
function fakeCanvas(context: object | null = {}) {
  const calls: unknown[][] = [];
  const ctx = {
    fillStyle: '',
    imageSmoothingQuality: '',
    fillRect: (...args: unknown[]) => calls.push(['fillRect', ...args]),
    drawImage: (...args: unknown[]) => calls.push(['drawImage', ...args]),
    ...context,
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: (kind: string) =>
      context === null || kind !== '2d' ? null : ctx,
    toBlob: vi.fn(),
  };
  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    calls,
    ctx,
    raw: canvas,
  };
}

describe('image crop (FC 029 F3, T1.2 D)', () => {
  it('selects the largest square of the photo at zoom 1, and a smaller one as the zoom grows', () => {
    /** The source square the crop draws: its corner and side in photo pixels. */
    const square = (
      width: number,
      height: number,
      crop: { zoom: number; x: number; y: number }
    ) => {
      const { canvas, calls } = fakeCanvas();
      drawSquare(canvas, { width, height } as ImageBitmap, crop, 300);
      const [, , sx, sy, side] = calls[1];
      return { sx, sy, side };
    };
    // A landscape photo: the square is as tall as the photo and slides sideways.
    expect(square(1000, 500, { zoom: 1, x: 0, y: 0 })).toEqual({
      sx: 0,
      sy: 0,
      side: 500,
    });
    expect(square(1000, 500, { zoom: 1, x: 1, y: 1 })).toEqual({
      sx: 500,
      sy: 0,
      side: 500,
    });
    expect(square(1000, 500, { zoom: 2, x: 0.5, y: 0.5 })).toEqual({
      sx: 375,
      sy: 125,
      side: 250,
    });
    // A portrait photo slides up and down.
    expect(square(400, 800, { zoom: 1, x: 0.5, y: 1 })).toEqual({
      sx: 0,
      sy: 400,
      side: 400,
    });
  });

  it('reads a file as an image, and answers null for what the browser cannot decode', async () => {
    const bitmap = { width: 10, height: 10 };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const file = new File(['x'], 'foto.png', { type: 'image/png' });
    await expect(openImage(file)).resolves.toBe(bitmap);
    // FC 115: a photo brought from a link is a Blob, not a File.
    const brought = new Blob(['x'], { type: 'image/webp' });
    await expect(openImage(brought)).resolves.toBe(bitmap);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValue(new Error('x'))
    );
    await expect(openImage(file)).resolves.toBeNull();
  });

  it('draws the chosen square resized to the width, over white', () => {
    const { canvas, calls, ctx } = fakeCanvas();
    const image = { width: 1000, height: 500 } as ImageBitmap;
    expect(drawSquare(canvas, image, { zoom: 2, x: 0.5, y: 0.5 }, 600)).toBe(
      true
    );
    expect([canvas.width, canvas.height]).toEqual([600, 600]);
    expect(ctx.fillStyle).toBe('#ffffff');
    expect(ctx.imageSmoothingQuality).toBe('high');
    expect(calls).toEqual([
      ['fillRect', 0, 0, 600, 600],
      ['drawImage', image, 375, 125, 250, 250, 0, 0, 600, 600],
    ]);
  });

  it('says so when the browser gives no 2D context', () => {
    const { canvas } = fakeCanvas(null);
    const image = { width: 10, height: 10 } as ImageBitmap;
    expect(drawSquare(canvas, image, { zoom: 1, x: 0, y: 0 }, 300)).toBe(false);
  });

  it('encodes as WebP, and as JPEG when the browser answers with another type', async () => {
    /** Encodes a frame on the given canvas, the one the document makes. */
    const canvasBlob = (canvas: HTMLCanvasElement) => {
      vi.stubGlobal('document', { createElement: () => canvas });
      return renderSquare(
        { width: 10, height: 10 } as ImageBitmap,
        WHOLE_CROP,
        300
      );
    };
    const webp = new Blob(['w'], { type: 'image/webp' });
    const first = fakeCanvas();
    first.raw.toBlob.mockImplementation((done: (blob: Blob) => void) =>
      done(webp)
    );
    await expect(canvasBlob(first.canvas)).resolves.toBe(webp);
    expect(first.raw.toBlob).toHaveBeenCalledTimes(1);
    expect(first.raw.toBlob.mock.calls[0].slice(1)).toEqual([
      'image/webp',
      0.85,
    ]);

    // An older Safari cannot encode WebP and returns a PNG: the JPEG is encoded instead.
    const png = new Blob(['p'], { type: 'image/png' });
    const jpeg = new Blob(['j'], { type: 'image/jpeg' });
    const second = fakeCanvas();
    second.raw.toBlob
      .mockImplementationOnce((done: (blob: Blob) => void) => done(png))
      .mockImplementationOnce((done: (blob: Blob) => void) => done(jpeg));
    await expect(canvasBlob(second.canvas)).resolves.toBe(jpeg);
    expect(second.raw.toBlob.mock.calls[1].slice(1)).toEqual([
      'image/jpeg',
      0.9,
    ]);

    // Nothing at all: null, never a throw.
    const third = fakeCanvas();
    third.raw.toBlob.mockImplementation((done: (blob: null) => void) =>
      done(null)
    );
    await expect(canvasBlob(third.canvas)).resolves.toBeNull();
  });
});

describe('T1.2 · CropNoUpscaleGate(I, M, N), its 8 rows (FC 117)', () => {
  // I: valid inputs; M: a frame of at least 300 px; N: no larger than its cap nor the frame.
  const facts = (
    photo: number,
    zoom: number,
    profileMax: number,
    outputSide: number
  ) => ({
    photoWidth: photo,
    photoHeight: photo,
    zoom,
    profileMax,
    outputSide,
  });
  it.each([
    [true, true, true, facts(1600, 1, 800, 800), 'CROP_OUTPUT_ALLOWED'],
    [true, true, false, facts(600, 1, 800, 800), 'CROP_UPSCALE_FORBIDDEN'],
    [true, false, true, facts(1000, 4, 300, 250), 'CROP_BELOW_MIN_SIDE'],
    [true, false, false, facts(1000, 4, 300, 300), 'CROP_BELOW_MIN_SIDE'],
    [false, true, true, facts(1600, 1, 1200, 800), 'CROP_INPUT_INVALID'],
    [false, true, false, facts(1600, 5, 800, 2000), 'CROP_INPUT_INVALID'],
    [false, false, true, facts(0, 1, 300, 300), 'CROP_INPUT_INVALID'],
    [
      false,
      false,
      false,
      facts(200, Number.NaN, 2000, 0),
      'CROP_INPUT_INVALID',
    ],
  ] as const)('I=%s M=%s N=%s → %s', (_i, _m, _n, input, verdict) => {
    expect(judgeCropOutput(input)).toBe(verdict);
  });

  it('caps each size at its profile even when the frame holds more', () => {
    expect(judgeCropOutput(facts(3000, 1, 300, 301))).toBe(
      'CROP_UPSCALE_FORBIDDEN'
    );
    expect(judgeCropOutput(facts(3000, 1, 2000, 2000))).toBe(
      'CROP_OUTPUT_ALLOWED'
    );
  });
});

describe('the sizes of a frame (FC 117 B1, T2.2)', () => {
  const square = (side: number) => ({ width: side, height: side });

  it('gives three sizes from a frame over 800 px, none larger than it', () => {
    expect(cropVariantPlan(square(1600), WHOLE_CROP)).toEqual({
      sourceSide: 1600,
      displaySide: 800,
      thumbSide: 300,
      zoomSide: 1600,
      lowResolution: false,
    });
    expect(
      cropVariantPlan({ width: 4000, height: 3000 }, WHOLE_CROP)
    ).toMatchObject({
      displaySide: 800,
      zoomSide: 2000,
    });
    expect(cropVariantPlan(square(1000), WHOLE_CROP)?.lowResolution).toBe(true);
  });

  it('drops a size equal to the page photo: 600 px makes two, 300 px one', () => {
    expect(cropVariantPlan(square(600), WHOLE_CROP)).toMatchObject({
      displaySide: 600,
      thumbSide: 300,
      zoomSide: null,
    });
    expect(cropVariantPlan(square(300), WHOLE_CROP)).toMatchObject({
      displaySide: 300,
      thumbSide: null,
      zoomSide: null,
    });
  });

  it('refuses a frame under 300 px, as a zoom can make one', () => {
    expect(cropVariantPlan(square(299), WHOLE_CROP)).toBeNull();
    expect(
      cropVariantPlan(square(1000), { zoom: 4, x: 0.5, y: 0.5 })
    ).toBeNull();
    expect(cropSourceSide(square(1000), { zoom: 4, x: 0, y: 0 })).toBe(250);
  });

  it('tries smaller zooms above the page photo when one weighs too much', () => {
    expect(zoomSteps(2000, 800)).toEqual([2000, 1600, 1200]);
    expect(zoomSteps(1600, 800)).toEqual([1600, 1200]);
    expect(zoomSteps(1100, 800)).toEqual([1100]);
  });
});

describe('the framing gestures (FC 117 T2.3)', () => {
  const photo = { width: 1000, height: 500 };

  it('keeps a frame within bounds, and puts back what is not a number', () => {
    const square = { width: 1000, height: 1000 };
    expect(zoomCrop({ zoom: 3, x: -1, y: 2 }, 3, photo)).toEqual({
      zoom: 4,
      x: 0,
      y: 1,
    });
    expect(panCrop({ zoom: 2, x: Number.NaN, y: 0.3 }, 0, 0, square)).toEqual({
      zoom: 2,
      x: 0.5,
      y: 0.3,
    });
    expect(zoomCrop({ zoom: Number.NaN, x: 0.5, y: 0.5 }, 1, square).zoom).toBe(
      1
    );
  });

  it('moves the photo with the pointer, and never past its edge', () => {
    // At zoom 1 the square (500 px) has 500 px of room sideways and none up or down.
    expect(panCrop(WHOLE_CROP, 0.5, 0.5, photo)).toEqual({
      zoom: 1,
      x: 0,
      y: 0.5,
    });
    expect(panCrop(WHOLE_CROP, -0.2, 0, photo)).toEqual({
      zoom: 1,
      x: 0.7,
      y: 0.5,
    });
    expect(panCrop(WHOLE_CROP, -5, 0, photo).x).toBe(1);
  });

  it('zooms around the point under the pointer, within 1 and 4', () => {
    const zoomed = zoomCrop(WHOLE_CROP, 2, photo);
    expect(zoomed).toEqual({ zoom: 2, x: 0.5, y: 0.5 });
    // Around the top-left corner, that corner stays put.
    expect(zoomCrop(WHOLE_CROP, 2, photo, { fx: 0, fy: 0 })).toEqual({
      zoom: 2,
      x: 1 / 3,
      y: 0,
    });
    expect(zoomCrop(zoomed, 10, photo).zoom).toBe(4);
    expect(zoomCrop(zoomed, 0.1, photo).zoom).toBe(1);
    expect(zoomCrop(zoomed, Number.NaN, photo).zoom).toBe(2);
  });

  it('centres the frame on a tapped point', () => {
    const zoomed = { zoom: 2, x: 0.5, y: 0.5 };
    expect(centerCropAt(zoomed, 0.5, 0.5, photo)).toEqual(zoomed);
    expect(centerCropAt(zoomed, 1, 1, photo)).toEqual({
      zoom: 2,
      x: 0.5 + 125 / 750,
      y: 1,
    });
  });
});

describe('drawing the sizes (FC 117)', () => {
  const image = { width: 2000, height: 2000 } as ImageBitmap;

  /** A document whose canvases encode blobs of the given sizes, one per canvas, in order. */
  function canvasesOf(...sizes: (number | null)[]) {
    const made: number[] = [];
    vi.stubGlobal('document', {
      createElement: () => {
        const { canvas, raw } = fakeCanvas();
        const size = sizes.shift();
        raw.toBlob.mockImplementation((done: (blob: Blob | null) => void) => {
          made.push(raw.width);
          done(
            size === null || size === undefined
              ? null
              : new Blob([new Uint8Array(size)], { type: 'image/webp' })
          );
        });
        return canvas;
      },
    });
    return made;
  }

  it('draws one size, or nothing without a 2D context', async () => {
    canvasesOf(10);
    await expect(renderSquare(image, WHOLE_CROP, 800)).resolves.toHaveProperty(
      'size',
      10
    );
    vi.stubGlobal('document', { createElement: () => fakeCanvas(null).canvas });
    await expect(renderSquare(image, WHOLE_CROP, 800)).resolves.toBeNull();
  });

  it('steps the zoom down while it weighs over 2 MB, and gives none when no step fits', async () => {
    const made = canvasesOf(3_000_000, 1_000);
    await expect(
      renderZoom(image, WHOLE_CROP, [2000, 1600, 1200])
    ).resolves.toMatchObject({
      side: 1600,
    });
    expect(made).toEqual([2000, 1600]);
    canvasesOf(3_000_000);
    await expect(renderZoom(image, WHOLE_CROP, [2000])).resolves.toBeNull();
    canvasesOf(null);
    await expect(renderZoom(image, WHOLE_CROP, [2000])).resolves.toBeNull();
  });
});
