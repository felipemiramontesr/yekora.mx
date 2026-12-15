/**
 * The shape every backoffice list that moves by cursor shares (FC 084 T1.3): the contract of one
 * page and the two query fields every such list takes. It depends on Zod only, so the site bundle
 * can import it.
 *
 * @module
 */
import { z } from 'zod';

/**
 * A page of a list that moves by cursor: no total, only whether there is more.
 *
 * @param item - The schema of one row.
 * @returns The schema of the page.
 */
export const cursorPage = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    limit: z.number().int().positive(),
    /**
     * The search stopped at its cap of rows read before the page filled (FC 105 T1.4): the page
     * holds what it found and `nextCursor` goes on searching from the last row read.
     */
    truncated: z.boolean().optional(),
  });

/**
 * The size and the cursor of a list, as its query documents them.
 *
 * @param maxLimit - The most rows a page may hold.
 * @returns The two optional query fields.
 */
export const cursorFields = (maxLimit: number) => ({
  limit: z.coerce.number().int().min(1).max(maxLimit).optional(),
  cursor: z.string().optional(),
});

/** The languages a search reads translated words in (FC 105 F2). */
const SEARCH_LANGS = ['es-MX', 'en'] as const;

/**
 * The search of a list (FC 105 T1.1): `q`, any value the table shows, at most 200 characters;
 * `lang`, the language its translated words (a status, a method) are read in, or both without it.
 */
export const searchFields = {
  q: z.string().max(200).optional(),
  lang: z.enum(SEARCH_LANGS).optional(),
};
