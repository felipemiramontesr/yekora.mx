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
