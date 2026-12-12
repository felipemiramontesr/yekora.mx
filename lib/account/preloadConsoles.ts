/**
 * Early loading of the consoles of the account area (FC 103 F0, T2.2). Each console is its own
 * chunk, fetched the first time it opens; this module fetches it a little earlier, when the person
 * points at its card or when the browser has nothing else to do, so the console opens at once.
 *
 * It never fetches a console the session may not open: every request passes {@link canOpen}, the
 * same rule as the area and the menu. A buyer therefore never downloads a console of the staff,
 * which keeps the buyer's bundle as it was (FC 043 T2.4).
 *
 * @module
 */
import type { MeResponse } from './authTypes';
import { canOpen } from './sections';

/** A section of the area. */
type Section = Parameters<typeof canOpen>[1];

/** The chunk of each console, by the section that opens it. */
export type ConsoleChunks = Partial<Record<Section, () => Promise<unknown>>>;

/** What the rule reads of the session. */
type Who = Pick<MeResponse, 'roles' | 'permissions'>;

/** The loaders already asked for: each chunk is requested once. */
const started = new WeakSet<() => Promise<unknown>>();

/** The wait before an idle load where the browser has no `requestIdleCallback` (Safari). */
const IDLE_FALLBACK_MS = 2000;

/**
 * Fetches the chunk of one console, when the session may open it.
 *
 * @param user - The session.
 * @param section - The section of the console.
 * @param chunks - The chunk of each console.
 * @returns The request, or null when nothing was fetched (not allowed, no chunk, or already asked).
 */
export function preloadConsole(
  user: Who,
  section: Section,
  chunks: ConsoleChunks
): Promise<unknown> | null {
  const load = chunks[section];
  if (load === undefined || started.has(load) || !canOpen(user, section)) {
    return null;
  }
  started.add(load);
  // A chunk that fails now is asked again when the console opens; nothing to say here.
  return load().catch(() => {
    started.delete(load);
  });
}

/**
 * Runs a task when the browser is idle, or after a short wait where it cannot tell.
 *
 * @param task - What to run.
 * @returns A function that cancels it.
 */
function whenIdle(task: () => void): () => void {
  if (typeof globalThis.requestIdleCallback === 'function') {
    const id = globalThis.requestIdleCallback(task);
    return () => globalThis.cancelIdleCallback(id);
  }
  const id = globalThis.setTimeout(task, IDLE_FALLBACK_MS);
  return () => globalThis.clearTimeout(id);
}

/** Whether the person asked the browser to save data, which an early load would waste. */
function savingData(): boolean {
  const connection = (
    globalThis.navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection;
  return connection?.saveData === true;
}

/**
 * Fetches, one after another and each when the browser is idle, the consoles the session may open.
 * Nothing is fetched for a browser that saves data.
 *
 * @param user - The session.
 * @param chunks - The chunk of each console.
 * @returns A function that stops what has not started yet.
 */
export function preloadWhenIdle(user: Who, chunks: ConsoleChunks): () => void {
  if (savingData()) return () => undefined;
  const queue = (Object.keys(chunks) as Section[]).filter((section) =>
    canOpen(user, section)
  );
  let cancel: () => void = () => undefined;
  let stopped = false;
  const next = () => {
    const section = queue.shift();
    if (section === undefined || stopped) return;
    cancel = whenIdle(() => {
      void Promise.resolve(preloadConsole(user, section, chunks)).then(next);
    });
  };
  next();
  return () => {
    stopped = true;
    cancel();
  };
}
