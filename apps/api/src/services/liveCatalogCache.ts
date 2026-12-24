/**
 * The one answer of `GET /v1/catalog/live` kept in memory (FC 128 T1.2).
 *
 * It holds a single entry whatever is asked (a product is looked up inside it), so no request can
 * make it grow. The entry lives 15 s at most and never past the next moment an offer starts or
 * ends, so a price is never served beyond its offer (LFPC art. 7 Bis). With several processes
 * those 15 s bound the staleness on their own; {@link LiveCatalogCache.invalidate} only makes the
 * process that took a change show it sooner.
 *
 * @module
 */

/** The longest an answer may be reused. */
const MAX_LIVE_CACHE_TTL_MS = 15_000;

/** What one read of the database gives. */
interface Loaded<T> {
  /** The answer to keep. */
  value: T;
  /** The next moment an offer starts or ends after the instant of the read, or null. */
  nextPromoBoundary: Date | null;
}

/** An answer and the moment, in epoch milliseconds, it stops being good. */
interface Entry<T> {
  value: T;
  expiresAt: number;
}

/** The cache of the live catalog. */
export interface LiveCatalogCache<T> {
  /** The answer in force, read again only when the kept one no longer is. */
  read: () => Promise<Entry<T>>;
  /** Forgets the answer, also one still being read, which may have started before the change. */
  invalidate: () => void;
}

/**
 * Creates the cache, empty.
 *
 * @param load - Reads the answer as of one instant: prices, offers and boundary all judge it.
 * @param now - Clock.
 * @returns The cache.
 */
export function createLiveCatalogCache<T>(
  load: (asOf: Date) => Promise<Loaded<T>>,
  now: () => Date
): LiveCatalogCache<T> {
  let entry: Entry<T> | null = null;
  // The read under way: whoever arrives while it runs waits for it instead of starting another.
  let flight: Promise<Entry<T>> | null = null;

  async function refresh(): Promise<Entry<T>> {
    const asOf = now();
    const { value, nextPromoBoundary } = await load(asOf);
    return {
      value,
      expiresAt: Math.min(
        asOf.getTime() + MAX_LIVE_CACHE_TTL_MS,
        nextPromoBoundary?.getTime() ?? Infinity
      ),
    };
  }

  async function start(): Promise<Entry<T>> {
    const mine = refresh();
    flight = mine;
    try {
      const fresh = await mine;
      // A change arrived meanwhile: this answer serves who asked before it, and is not kept.
      if (flight === mine) entry = fresh;
      return fresh;
    } finally {
      if (flight === mine) flight = null;
    }
  }

  return {
    read() {
      if (entry !== null && now().getTime() < entry.expiresAt) {
        return Promise.resolve(entry);
      }
      return flight ?? start();
    },
    invalidate() {
      entry = null;
      flight = null;
    },
  };
}

/**
 * The `Cache-Control` of an answer: the whole seconds it has left when it is sent, rounded down,
 * so no copy outlives the entry; under one second it is not stored at all.
 *
 * @param expiresAt - When the entry stops being good, in epoch milliseconds.
 * @param at - The moment it is sent.
 * @returns The header.
 */
export function liveCacheControl(expiresAt: number, at: Date): string {
  const seconds = Math.floor((expiresAt - at.getTime()) / 1000);
  return seconds >= 1 ? `public, max-age=${seconds}` : 'no-store';
}
