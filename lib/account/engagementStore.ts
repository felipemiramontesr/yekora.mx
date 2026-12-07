/**
 * What the signed-in person saved and waits for (FC 093 F2), kept in memory and shared by every
 * heart and every «Avísame» of the page, so a catalog of 48 cards asks the API once, not 48 times.
 *
 * It follows the same rule as the header (lib/account/headerSession.ts): a visitor with no session
 * hint never asks the API, and nothing here is written to the browser. The API stays the proof:
 * the lists only paint which controls are pressed.
 *
 * @module
 */
import {
  listEngagement,
  type EngagementList,
} from '@/lib/api/engagementClient';
import { readSessionFirstName } from './sessionHint';

/** The slugs of each list, and whether they were read. */
interface EngagementSnapshot {
  wishlist: ReadonlySet<string>;
  'stock-alerts': ReadonlySet<string>;
  /** True once the API answered for this page. */
  loaded: boolean;
}

const EMPTY: EngagementSnapshot = {
  wishlist: new Set(),
  'stock-alerts': new Set(),
  loaded: false,
};

let snapshot: EngagementSnapshot = EMPTY;
let asking = false;
const listeners = new Set<() => void>();

function publish(next: EngagementSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

/**
 * The lists as they are known now; the same object until something changes.
 *
 * @returns The slugs saved and the slugs with an alert.
 */
export function getEngagementSnapshot(): EngagementSnapshot {
  return snapshot;
}

/**
 * The lists of a page that is prerendered: nothing is known.
 *
 * @returns Empty lists.
 */
export function getServerEngagementSnapshot(): EngagementSnapshot {
  return EMPTY;
}

/**
 * Calls back whenever a list changes.
 *
 * @param listener - What to do after a change.
 * @returns The function that stops listening.
 */
export function subscribeEngagement(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Reads both lists once, if the browser holds a session hint. Several controls mounting together
 * ask once; a visitor asks nothing and forgets what was known.
 *
 * @returns Resolves when the answer, if any, has been published.
 */
export async function loadEngagement(): Promise<void> {
  if (readSessionFirstName() === null) {
    if (snapshot.loaded) publish(EMPTY);
    return;
  }
  if (asking || snapshot.loaded) return;
  asking = true;
  try {
    const [saved, alerts] = await Promise.all([
      listEngagement('wishlist'),
      listEngagement('stock-alerts'),
    ]);
    if (saved.ok && alerts.ok) {
      publish({
        wishlist: new Set(saved.data.items.map((item) => item.slug)),
        'stock-alerts': new Set(alerts.data.items.map((item) => item.slug)),
        loaded: true,
      });
    }
  } finally {
    asking = false;
  }
}

/**
 * Records a change the API accepted, so every control of the page shows it at once.
 *
 * @param list - The wishlist or the stock alerts.
 * @param slug - The product.
 * @param present - Whether it is in the list now.
 */
export function markEngagement(
  list: EngagementList,
  slug: string,
  present: boolean
): void {
  const next = new Set(snapshot[list]);
  if (present) next.add(slug);
  else next.delete(slug);
  publish({ ...snapshot, [list]: next });
}

/** Forgets everything, as when the session ends. */
export function resetEngagement(): void {
  publish(EMPTY);
}
