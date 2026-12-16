/**
 * How the `image-delivery-insight` audit of Lighthouse is read (FC 105 F3b, T1.6).
 *
 * Chrome paints at the pixel ratio of the host, not the one Lighthouse emulates. The DevTools
 * insight corrects a painted size with the ratio of the first viewport event of the trace; when
 * that event comes before the emulation it carries ratio 1, and the insight compares a photo
 * with its size in CSS pixels: on the emulated phone (ratio 1.75) a 600 px photo shown at 346 CSS
 * pixels, which needs 605, reads as 14 KiB too big in some runs and not in others. DevTools says
 * so itself: without the correction "the results may be very misleading".
 *
 * Such a finding is recognised by the report alone: the displayed size it gives equals the CSS
 * box of the image while the emulated ratio is not 1. It is then judged again the way the insight
 * would have with the ratio (displayed × ratio, same estimate, same 4096-byte threshold). Any
 * other finding, or one this reading does not recognise, still fails.
 *
 * @module
 */
import { z } from 'zod';

/** Bytes an image must waste before the insight objects to it (DevTools `BYTE_SAVINGS_THRESHOLD`). */
const IMAGE_SAVINGS_THRESHOLD_BYTES = 4096;

/** The reason the insight gives when a file is larger than its displayed size. */
const RESPONSIVE_REASON =
  /\((\d+)x(\d+)\) for its displayed dimensions \((\d+)x(\d+)\)/;

/** One image the insight objects to, with what this reading needs. */
const finding = z.object({
  totalBytes: z.number(),
  node: z.object({
    boundingRect: z.object({ width: z.number(), height: z.number() }),
  }),
  subItems: z.object({
    items: z.array(z.object({ reason: z.string() })).min(1),
  }),
});

/** Whether two sizes in pixels are the same, up to the rounding of the insight. */
function sameSize(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1;
}

/**
 * Whether one reason is a size that only lost the pixel ratio: the displayed size is the CSS box,
 * and with the ratio the file wastes no more than the threshold.
 *
 * @param reason - The reason of a sub-item of the finding.
 * @param box - The CSS box of the image.
 * @param totalBytes - The bytes of the image.
 * @param ratio - The pixel ratio of the emulated device.
 */
function onlyLostRatio(
  reason: string,
  box: { width: number; height: number },
  totalBytes: number,
  ratio: number
): boolean {
  const match = RESPONSIVE_REASON.exec(reason);
  if (match === null) return false;
  const [fileWidth, fileHeight, shownWidth, shownHeight] = match
    .slice(1)
    .map(Number);
  if (!sameSize(shownWidth, box.width) || !sameSize(shownHeight, box.height)) {
    return false;
  }
  const shownPixels = box.width * ratio * box.height * ratio;
  const wasted = Math.max(0, 1 - shownPixels / (fileWidth * fileHeight));
  return wasted * totalBytes <= IMAGE_SAVINGS_THRESHOLD_BYTES;
}

/**
 * Whether the insight objects to an image for a reason other than a lost pixel ratio.
 *
 * @param item - One item of the details of the insight.
 * @param ratio - The pixel ratio of the emulated device.
 */
function objectsTo(item: unknown, ratio: number): boolean {
  const parsed = finding.safeParse(item);
  if (!parsed.success || ratio === 1) return true;
  const { totalBytes, node, subItems } = parsed.data;
  return !subItems.items.every(({ reason }) =>
    onlyLostRatio(reason, node.boundingRect, totalBytes, ratio)
  );
}

/**
 * Whether a failing `image-delivery-insight` stands once the findings that only lost the pixel
 * ratio are judged again with it. Details without images stand: nothing is excused unread.
 *
 * @param details - The details of the insight in the report.
 * @param ratio - The pixel ratio of the emulated device (`configSettings.screenEmulation`).
 */
export function deliveryStands(details: unknown, ratio: number): boolean {
  const parsed = z
    .object({ items: z.array(z.unknown()).min(1) })
    .safeParse(details);
  return (
    !parsed.success || parsed.data.items.some((item) => objectsTo(item, ratio))
  );
}
