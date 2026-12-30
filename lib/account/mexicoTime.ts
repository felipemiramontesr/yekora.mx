/**
 * The clock of the console's windows (FC 085 T2.11): people type and read the time of Mexico
 * City; the API stores and judges UTC. Mexico City keeps UTC−6 all year since the 2022 reform
 * (no daylight saving), so the conversion is a fixed offset, written out so nobody has to guess
 * whose clock a time was typed on.
 *
 * @module
 */

/** The offset of Mexico City, as ISO-8601 writes it. */
const MEXICO_OFFSET = '-06:00';
/** The same offset, in milliseconds. */
const MEXICO_OFFSET_MS = -6 * 60 * 60 * 1000;

/** A time as `<input type="datetime-local">` holds it: `2026-12-02T12:00`. */
const LOCAL_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * The UTC instant of a time typed in Mexico City: `2026-12-02T12:00` → `2026-12-02T18:00:00.000Z`.
 *
 * @param local - The time as the input holds it.
 * @returns The instant in UTC (ISO-8601 with `Z`), or null when it is not a valid time.
 */
export function mexicoToUtc(local: string): string | null {
  if (!LOCAL_PATTERN.test(local)) return null;
  const instant = new Date(`${local}:00${MEXICO_OFFSET}`);
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
}

/**
 * The time of Mexico City of a UTC instant, as the input holds it:
 * `2026-12-02T18:00:00.000Z` → `2026-12-02T12:00`.
 *
 * @param iso - The instant, as the API answers it.
 * @returns The time in Mexico City.
 */
export function utcToMexico(iso: string): string {
  return new Date(new Date(iso).getTime() + MEXICO_OFFSET_MS)
    .toISOString()
    .slice(0, 16);
}

/**
 * The day it is in Mexico City at an instant, as a DATE writes it: until 06:00 UTC it is still the
 * day before (FC 144: a product is featured until the end of its last day there).
 *
 * @param at - The instant.
 * @returns The day, `YYYY-MM-DD`.
 */
export function mexicoDateOf(at: Date): string {
  return utcToMexico(at.toISOString()).slice(0, 10);
}
