/**
 * The public status of the store (FC 099, `GET /v1/status`): whether it is in maintenance, until
 * when and its message. No session and no cache. It fails open: offline, a timeout or an answer
 * outside the contract read as the store open, so the site and the counter never block on it; the
 * API itself still refuses what the window stops.
 *
 * @module
 */
import {
  type PublicStatus,
  publicStatusSchema,
} from '@/lib/account/maintenanceTypes';
import { API_URL, call, json } from '@/lib/api/http';

/** The status read is light; a slow API must not delay the page. */
const TIMEOUT_MS = 8_000;

/** The store open: what any failure reads as. */
const OPEN: PublicStatus['maintenance'] = {
  active: false,
  endsAt: null,
  message: { es: '', en: '' },
};

/**
 * Reads whether the store is in maintenance.
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @returns The window as the public sees it; the store open when it cannot be read.
 */
export async function readStoreStatus(
  fetchImpl: typeof fetch = fetch
): Promise<PublicStatus['maintenance']> {
  const answer = await call(
    fetchImpl,
    `${API_URL}/v1/status`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    },
    TIMEOUT_MS
  );
  if (typeof answer === 'string' || !answer.ok) return OPEN;
  const parsed = publicStatusSchema.safeParse(await json(answer));
  return parsed.success ? parsed.data.maintenance : OPEN;
}

/** After the announced end, a second of slack before the status is read again. */
const REOPEN_SLACK_MS = 1_000;

/** A far end is read again within the hour, never left to a timer the browser would overflow. */
const MAX_WAIT_MS = 60 * 60_000;

/** What the page currently knows; the store open until the first read lands. */
let current: PublicStatus['maintenance'] = OPEN;
/** Components following the status. */
const listeners = new Set<() => void>();
/** The first subscriber starts the one read of the page. */
let started = false;

/**
 * Reads the status, tells every follower, and, while a window is announced, reads again once it
 * should be over, so the banner leaves and the buttons come back without a reload.
 */
async function refresh(): Promise<void> {
  current = await readStoreStatus();
  for (const listener of listeners) listener();
  const end =
    current.active && current.endsAt ? Date.parse(current.endsAt) : Number.NaN;
  if (Number.isFinite(end)) {
    setTimeout(
      () => void refresh(),
      Math.min(Math.max(end - Date.now(), 0) + REOPEN_SLACK_MS, MAX_WAIT_MS)
    );
  }
}

/**
 * Follows the status of the store, shaped for React's `useSyncExternalStore` (FC 099 F2). One
 * read per page, started by the first follower after hydration, so the prerendered page and SEO
 * never wait on it.
 *
 * @param listener - Called whenever the status changes.
 * @returns Stops following.
 */
export function subscribeStoreStatus(listener: () => void): () => void {
  listeners.add(listener);
  if (!started) {
    started = true;
    void refresh();
  }
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The status as last read: the store open before the first read, on the server and on failure.
 *
 * @returns The window as the public sees it.
 */
export function storeStatusSnapshot(): PublicStatus['maintenance'] {
  return current;
}
