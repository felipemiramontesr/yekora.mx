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
