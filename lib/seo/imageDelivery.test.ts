import { describe, expect, it } from 'vitest';
import { deliveryStands } from './imageDelivery';

/** DevTools `BYTE_SAVINGS_THRESHOLD`: bytes an image must waste before the insight objects. */
const THRESHOLD = 4096;

/** The reason DevTools gives for a file larger than its displayed size. */
function tooBig(file: number, shown: number): string {
  return `This image file is larger than it needs to be (${file}x${file}) for its displayed dimensions (${shown}x${shown}). Use responsive images to reduce the image download size.`;
}

/** One finding of the insight: a square photo in a square CSS box. */
function finding(box: number, reasons: string[], totalBytes = 20_978) {
  return {
    totalBytes,
    node: { boundingRect: { width: box, height: box } },
    subItems: { items: reasons.map((reason) => ({ reason })) },
  };
}

describe('image-delivery-insight read with the pixel ratio (FC 105 F3b)', () => {
  it('excuses what the CI runs reported: 600 px shown at 346 and 380 CSS px on a 1.75 phone', () => {
    expect(
      deliveryStands({ items: [finding(346, [tooBig(600, 346)])] }, 1.75)
    ).toBe(false);
    expect(
      deliveryStands({ items: [finding(346, [tooBig(600, 347)])] }, 1.75)
    ).toBe(false);
    expect(
      deliveryStands({ items: [finding(380, [tooBig(600, 380)])] }, 1.75)
    ).toBe(false);
  });

  it('keeps a photo that is still too big once the ratio is applied', () => {
    // 1200 px for 346 CSS px × 1.75 = 605: three quarters of the bytes wasted.
    expect(
      deliveryStands({ items: [finding(346, [tooBig(1200, 346)])] }, 1.75)
    ).toBe(true);
  });

  it('keeps a finding whose displayed size already carries the ratio', () => {
    expect(
      deliveryStands({ items: [finding(346, [tooBig(1200, 605)])] }, 1.75)
    ).toBe(true);
    expect(
      deliveryStands({ items: [finding(346, [tooBig(600, 346)])] }, 1)
    ).toBe(true);
  });

  it('keeps an image with a reason other than its size, or any image of several', () => {
    expect(
      deliveryStands(
        {
          items: [
            finding(346, [tooBig(600, 346), 'Using a modern image format']),
          ],
        },
        1.75
      )
    ).toBe(true);
    expect(
      deliveryStands(
        {
          items: [
            finding(346, [tooBig(600, 346)]),
            finding(346, [tooBig(1200, 346)]),
          ],
        },
        1.75
      )
    ).toBe(true);
  });

  it('excuses up to the threshold of the insight and no further', () => {
    // 605 shown of 640: 10.6 % of the pixels; the bytes decide.
    const bytesAt = (wastedBytes: number) =>
      Math.floor(wastedBytes / (1 - (346 * 1.75) ** 2 / 640 ** 2));
    expect(
      deliveryStands(
        {
          items: [finding(346, [tooBig(640, 346)], bytesAt(THRESHOLD))],
        },
        1.75
      )
    ).toBe(false);
    expect(
      deliveryStands(
        {
          items: [finding(346, [tooBig(640, 346)], bytesAt(THRESHOLD + 64))],
        },
        1.75
      )
    ).toBe(true);
  });

  it('never excuses what it cannot read', () => {
    expect(deliveryStands(undefined, 1.75)).toBe(true);
    expect(deliveryStands({ items: [] }, 1.75)).toBe(true);
    expect(deliveryStands({ items: [{ url: '/v1/media/x' }] }, 1.75)).toBe(
      true
    );
    expect(
      deliveryStands({ items: [finding(346, ['Something else'])] }, 1.75)
    ).toBe(true);
  });
});
