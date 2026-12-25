/**
 * Contract of the stores (FC 127, K-132), shared by the browser and the API (ADR 0008): what
 * `/v1/admin/locations` accepts and answers. Any number of stores fits: a new one is a row, never
 * a change of code. One of them is the web warehouse, the only one the online store sells from.
 * It depends on Zod only, so the site bundle can import it.
 *
 * @module
 */
import { z } from 'zod';

/** The most stores one person can be given in a single request. */
const MAX_LOCATIONS = 100;

/** The id of a store, as a row of `store_locations`. */
const locationId = z.number().int().positive();

/**
 * The store a write happens in, in its body (T1.4). Leaving it out means the only store the
 * person reaches; with several, the request is refused.
 */
export const locationField = { locationId: locationId.optional() };

/** The same in a query: a list without it shows every store the person reaches (O4). */
export const locationQueryField = {
  locationId: z.coerce.number().int().positive().optional(),
};

/** The store a row of a list belongs to; optional for answers older than FC 127 (Q03). */
export const locationRowField = { locationId: locationId.optional() };

/** A second store a row names, besides its own (FC 131): optional for the same reason. */
export const orderLocationField = { orderLocationId: locationId.optional() };

/** The stores a person of the staff works in; replacing them is one request, never empty. */
export const locationIdsSchema = z.array(locationId).min(1).max(MAX_LOCATIONS);

/** One store, as the panel shows it. */
export const locationSchema = z.strictObject({
  id: locationId,
  /** Short stable name in capitals, e.g. `TIENDA_1`; it is chosen once. */
  code: z.string(),
  name: z.string(),
  /** Whether the online store sells from it. Exactly one store has it. */
  isWebFulfillment: z.boolean(),
  isActive: z.boolean(),
});

/** Answer of `GET /v1/admin/locations`: the stores the actor may see. */
export const locationListSchema = z.strictObject({
  items: z.array(locationSchema),
});

/**
 * Answer of `GET /v1/admin/locations/directory` (FC 131): the active stores by name, for whoever
 * asks another store for merchandise or reads where a sale was charged. It says nothing else of a
 * store the reader does not work in.
 */
export const locationDirectorySchema = z.strictObject({
  items: z.array(
    z.strictObject({ id: locationId, code: z.string(), name: z.string() })
  ),
});

/** One store of the directory. */
export type LocationName = z.infer<
  typeof locationDirectorySchema
>['items'][number];

const name = z.string().trim().min(2).max(120);

/** Body of `POST /v1/admin/locations`. The store is born inactive (FC 127 O4). */
export const locationCreateRequestSchema = z.strictObject({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/),
  name,
});

/** Body of `PATCH /v1/admin/locations/:id`: rename it, switch it on or off or make it the web warehouse. */
export const locationUpdateRequestSchema = z
  .strictObject({
    name: name.optional(),
    isActive: z.boolean().optional(),
    isWebFulfillment: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined));

/** One store. */
export type LocationView = z.infer<typeof locationSchema>;

/** What a new store carries. */
export type LocationCreate = z.infer<typeof locationCreateRequestSchema>;

/** What a change of a store may carry. */
export type LocationChange = z.infer<typeof locationUpdateRequestSchema>;
