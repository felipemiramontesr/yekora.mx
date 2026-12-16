/**
 * Transport shared by the browser clients of the API (FC 012, FC 028): one request with a
 * timeout, where being offline, a timeout or a network error become a typed reason instead of a
 * rejection, so no client ever throws.
 *
 * @module
 */
import type { z } from 'zod';

/** The production API. */
const PRODUCTION_API = 'https://apiv1.yekora.mx';

/**
 * The API. E2E tests intercept it; they never reach production. For local work only,
 * `NEXT_PUBLIC_API_URL=http://localhost:3001` in `.env.local` points a development server at the API
 * running on this machine; anything that is not a `http://localhost:` address is ignored, so a
 * build can never be pointed anywhere else by mistake.
 */
export const API_URL = process.env.NEXT_PUBLIC_API_URL?.startsWith(
  'http://localhost:'
)
  ? process.env.NEXT_PUBLIC_API_URL
  : PRODUCTION_API;

/** What `NEXT_PUBLIC_MEDIA_ORIGIN` may name: the site itself (empty) or a `localhost` port. */
const LOCAL_MEDIA_ORIGIN = /^(?:http:\/\/localhost:\d{1,5})?$/;

/**
 * Where the product photos (`/v1/media/<sha256>`) are read from (FC 105 F3b): the API, unless a
 * build of the E2E catalog sets `NEXT_PUBLIC_MEDIA_ORIGIN` to the site itself (empty) or to a
 * `localhost` port, so Lighthouse and the browsers measure real photos with production blocked.
 * Any other value is ignored (A03); the production build may not set it at all (A08, checked by
 * `checkPipelineIntegrity`).
 */
export const MEDIA_ORIGIN =
  process.env.NEXT_PUBLIC_MEDIA_ORIGIN !== undefined &&
  LOCAL_MEDIA_ORIGIN.test(process.env.NEXT_PUBLIC_MEDIA_ORIGIN)
    ? process.env.NEXT_PUBLIC_MEDIA_ORIGIN
    : API_URL;

/** Why a request did not give an answer within the contract. */
export type TransportFailure = 'offline' | 'timeout' | 'server' | 'invalid';

/**
 * Sends one request with a timeout.
 *
 * @param fetchImpl - The fetch to use (injectable for tests).
 * @param url - Absolute URL.
 * @param init - Request options.
 * @param timeoutMs - Budget before aborting.
 * @returns The response, or `offline` / `timeout` when there was none.
 */
export async function call(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response | 'offline' | 'timeout'> {
  if (globalThis.navigator?.onLine === false) return 'offline';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const answer = await fetchImpl(url, {
    ...init,
    signal: controller.signal,
  }).catch((): 'offline' | 'timeout' =>
    controller.signal.aborted ? 'timeout' : 'offline'
  );
  clearTimeout(timer);
  return answer;
}

/**
 * Body of an answer as JSON.
 *
 * @param answer - The response.
 * @returns The parsed body, or undefined when it is not JSON.
 */
export function json(answer: Response): Promise<unknown> {
  return answer.json().catch(() => undefined);
}

/** Who hears that the API said the session is gone (FC 101 T2.1). */
const expiryListeners = new Set<() => void>();

/**
 * Listens for the API saying that the session is gone: a `401` whose `detail` is
 * `SESSION_INVALID_OR_EXPIRED`, from any request of {@link sessionRequest} (FC 101 F1). The account
 * area listens, so a console that meets it puts the person out instead of saying it in place.
 * The sign-out, «forget this device» and the checkout, which a guest also uses, send their own
 * requests and never call it (FC 101 O1).
 *
 * @param listener - Called once for each such answer.
 * @returns Stops listening.
 */
export function onSessionExpired(listener: () => void): () => void {
  expiryListeners.add(listener);
  return () => {
    expiryListeners.delete(listener);
  };
}

/** Whether an answer says the session is gone: only that 401, never another code or status. */
function sessionGone(status: number, payload: unknown): boolean {
  return (
    status === 401 &&
    (payload as { detail?: unknown } | undefined)?.detail ===
      'SESSION_INVALID_OR_EXPIRED'
  );
}

/** A JSON answer within its contract, or why there is none. */
type ApiResult<T, R> =
  { ok: true; data: T } | { ok: false; reason: R | TransportFailure };

/**
 * Sends one request with the session cookie (FC 028 account, FC 029 catalog console) and reads
 * its JSON answer against its schema: a refusal becomes the reason `refusal` names, an answer
 * outside the contract `invalid`, a missing one the transport failure.
 *
 * @param fetchImpl - The fetch to use (injectable for tests).
 * @param path - Path on the API, e.g. `/v1/account/me`.
 * @param init - Method, headers and the JSON body or the raw bytes, if any.
 * @param timeoutMs - Budget before aborting.
 * @param schema - The contract of a 2xx answer.
 * @param refusal - The reason of a non-2xx answer, from its status and body.
 * @returns The parsed answer, or why there is none.
 */
export async function sessionRequest<T, R>(
  fetchImpl: typeof fetch,
  path: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: object;
    /** Raw bytes sent as they are (an image upload), instead of a JSON body. */
    raw?: Blob;
  },
  timeoutMs: number,
  schema: z.ZodType<T>,
  refusal: (status: number, body: unknown) => R
): Promise<ApiResult<T, R>> {
  const answer = await call(
    fetchImpl,
    `${API_URL}${path}`,
    {
      method: init.method,
      credentials: 'include',
      headers: init.headers,
      body: init.raw ?? (init.body && JSON.stringify(init.body)),
    },
    timeoutMs
  );
  if (typeof answer === 'string') return { ok: false, reason: answer };
  const payload = await json(answer);
  if (!answer.ok) {
    if (sessionGone(answer.status, payload)) {
      for (const listener of expiryListeners) listener();
    }
    return { ok: false, reason: refusal(answer.status, payload) };
  }
  const parsed = schema.safeParse(payload);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, reason: 'invalid' };
}

/**
 * A path with the filters that were given, as its query (FC 084, FC 085): an empty or absent
 * filter is left out, so the API applies its own default.
 *
 * @param path - The path of the list.
 * @param filters - Each filter by name; undefined or empty when not given.
 * @returns The path, with `?…` only when some filter was given.
 */
function withQuery(
  path: string,
  filters: Record<string, string | undefined>
): string {
  const given = Object.entries(filters).filter(
    (entry): entry is [string, string] => Boolean(entry[1])
  );
  return given.length > 0
    ? `${path}?${new URLSearchParams(given).toString()}`
    : path;
}

/**
 * The refusal of an answer of the panel's consoles (FC 084, FC 085): the limit by itself, a code
 * the console knows by name, or `unknown`.
 *
 * @param codes - The machine codes the console explains by name.
 * @returns How an answer that is not 2xx reads.
 */
export function codedRefusal<Code extends string>(codes: readonly Code[]) {
  return (status: number, body: unknown): Code | 'rate_limited' | 'unknown' => {
    if (status === 429) return 'rate_limited';
    const detail = (body as { detail?: unknown } | undefined)?.detail;
    return codes.find((code) => code === detail) ?? 'unknown';
  };
}

/**
 * One list of a console, with the filters that were given (FC 084, FC 085).
 *
 * @param fetchImpl - `fetch`, injectable for tests.
 * @param path - The path of the list.
 * @param filters - Each filter by name; undefined or empty when not given.
 * @param timeoutMs - How long to wait.
 * @param schema - The page as the API answers it.
 * @param refusal - How an answer that is not 2xx reads.
 * @returns The page, or why there is none.
 */
export function sessionList<T, R>(
  fetchImpl: typeof fetch,
  path: string,
  filters: Record<string, string | undefined>,
  timeoutMs: number,
  schema: z.ZodType<T>,
  refusal: (status: number, body: unknown) => R
) {
  return sessionRequest(
    fetchImpl,
    withQuery(path, filters),
    { method: 'GET', headers: { Accept: 'application/json' } },
    timeoutMs,
    schema,
    refusal
  );
}

/**
 * The two requests of a panel console (FC 085, FC 087), bound to its refusal codes and its wait:
 * one list with its filters, and one write (a creation by POST or a change by PATCH) with its
 * `Idempotency-Key`. Shared so each console client only names its paths and its schemas.
 *
 * @param codes - The machine codes the console explains by name.
 * @param timeoutMs - How long to wait for each request.
 * @returns `list` and `write`, each answering the data or a typed reason, never throwing.
 */
export function consoleRequests<Code extends string>(
  codes: readonly Code[],
  timeoutMs: number
) {
  const refusal = codedRefusal(codes);
  return {
    list<T>(
      path: string,
      filters: Record<string, string | undefined>,
      schema: z.ZodType<T>,
      fetchImpl: typeof fetch
    ) {
      return sessionList(fetchImpl, path, filters, timeoutMs, schema, refusal);
    },
    write<T>(
      method: 'POST' | 'PATCH',
      path: string,
      body: object,
      idempotencyKey: string,
      schema: z.ZodType<T>,
      fetchImpl: typeof fetch
    ) {
      return sessionRequest(
        fetchImpl,
        path,
        {
          method,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKey,
          },
          body,
        },
        timeoutMs,
        schema,
        refusal
      );
    },
  };
}
