/**
 * The search box of a paginated list (FC 105 T1.1, `ServerTableSearchGate(V, N)`): the optional
 * `q` of every list that pages by cursor, judged in one place so each list reads it the same way.
 *
 * - V: `q` is absent or a string of at most 200 characters; otherwise the query is
 *   refused (`INVALID_QUERY_PARAMS`, 400). Each list's strict query schema holds
 *   {@link searchParam}, so `judgeListQuery` refuses it before anything is read.
 * - N: once trimmed, something is left to look for; otherwise the list reads as if no search
 *   were given.
 *
 * With both, the text becomes a `LIKE` pattern that finds it anywhere, with `\`, `%` and `_` taken
 * literally (`LIKE ? ESCAPE '\\'`, always a bound parameter). What SQL cannot read (a translated
 * word, a value kept encrypted) is compared in memory with {@link fold}, so both sides ignore case
 * and accents alike.
 *
 * @module
 */
import { searchFields } from '../../../../lib/account/cursorPage';

/** The `q` of a list's query schema: optional, at most 200 characters (T1.1, V). */
const searchParam = searchFields.q;

/** A character `LIKE` reads as a wildcard or as its escape. */
const LIKE_SPECIAL = /[\\%_]/g;

/**
 * The `LIKE` pattern that finds `text` anywhere, its wildcards taken literally. It goes to SQL as a
 * bound parameter, with `ESCAPE '\\'` written in the statement.
 *
 * @param text - What to look for, already trimmed.
 * @returns `%text%` with `\`, `%` and `_` escaped.
 */
function likeContains(text: string): string {
  const escaped = text.replaceAll(LIKE_SPECIAL, String.raw`\$&`);
  return `%${escaped}%`;
}

/** What a list does with its `q` (T1.1). */
type SearchVerdict =
  | { code: 'REFUSE_INVALID_QUERY_PARAMS' }
  | { code: 'QUERY_UNFILTERED_KEYSET' }
  | {
      code: 'QUERY_FILTERED_KEYSET';
      /** The text as the person wrote it, trimmed: what a list compares with what it shows. */
      text: string;
      /** The same text as a `LIKE` pattern, for the columns SQL reads. */
      pattern: string;
    };

/**
 * Judges the `q` of a list (T1.1), V then N.
 *
 * @param raw - `q` as the query string carried it, or undefined.
 * @returns The refusal, an unfiltered list, or the text and its pattern.
 */
export function judgeSearch(raw: unknown): SearchVerdict {
  const parsed = searchParam.safeParse(raw);
  if (!parsed.success) return { code: 'REFUSE_INVALID_QUERY_PARAMS' };
  const text = parsed.data?.trim() ?? '';
  if (text === '') return { code: 'QUERY_UNFILTERED_KEYSET' };
  return { code: 'QUERY_FILTERED_KEYSET', text, pattern: likeContains(text) };
}

/**
 * A text without case and without accents, so «martinez» finds «Martínez» in memory as the
 * collation of the database finds it in SQL.
 *
 * @param text - Any text.
 * @returns The text folded.
 */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es-MX');
}

/** The parameters of a query string whose value is what someone searched (A09: never logged). */
const SEARCH_PARAMS = /([?&](?:q|search)=)[^&#]*/g;

/**
 * A URL as the log may keep it (FC 105 A09): what someone searched is personal more often than
 * not (a name, an e-mail), so the value of `q` and `search` is replaced before it is written.
 *
 * @param url - The URL of the request, path and query string.
 * @returns The same URL with those values redacted.
 */
export function withoutSearch(url: string): string {
  return url.replaceAll(SEARCH_PARAMS, '$1[REDACTED]');
}
