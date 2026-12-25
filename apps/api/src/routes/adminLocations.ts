/**
 * The stores in the panel (FC 127 F0, K-132): `/v1/admin/locations`.
 *
 * The guard of app.ts checks the session, the authenticator and the permission first. Then:
 *
 * - `GET /v1/admin/locations` (`inventory:read`, which every role of the staff holds) lists the
 *   stores the actor may see: all of them for the owner and the administrators, their own for the
 *   rest (T1.3).
 * - `GET /v1/admin/locations/directory` (`inventory:read`) names every active store, and nothing
 *   else of it, to anyone of the staff (FC 131, Enmienda 2).
 * - `POST /v1/admin/locations` (`locations:manage`) creates one, inactive (O4).
 * - `PATCH /v1/admin/locations/:id` (`locations:manage`) renames it, switches it on or off or makes
 *   it the web warehouse; there is always exactly one (P2). One with something open is not switched
 *   off (FC 131 T1.5).
 * Writes run once per `Idempotency-Key`, in the order key, payload, mutation, and record their
 * `audit_log` entry in the same transaction.
 *
 * @module
 */
import type { FastifyInstance } from 'fastify';
import {
  locationCreateRequestSchema,
  locationDirectorySchema,
  locationListSchema,
  locationUpdateRequestSchema,
  type LocationView,
} from '../../../../lib/account/locationTypes';
import { problem } from '../lib/problem';
import type { Db, Transactional } from '../services/db';
import {
  checkIdempotencyKey,
  type MutationAnswer,
} from '../services/idempotency';
import type { SessionUser } from '../services/identity';
import {
  createLocation,
  listActiveLocationDirectory,
  listLocations,
  type LocationRefusal,
  updateLocation,
} from '../services/locations';
import { idParams, refuse, runOnce } from './catalogMutation';

/** Dependencies of the stores. */
interface AdminLocationsDeps {
  /** Database with transactions. */
  db: Db & Transactional;
  /** Clock. */
  now: () => Date;
}

/** Status and title of each refusal of a write. */
const REFUSALS: Readonly<Record<LocationRefusal, readonly [number, string]>> = {
  LOCATION_NOT_FOUND: [404, 'Not found'],
  LOCATION_CODE_TAKEN: [409, 'Another store has that code'],
  LOCATION_HAS_ACTIVE_OPERATIONS: [
    409,
    'The store has an open till, a transfer on its way, or orders or returns to finish',
  ],
  WEB_LOCATION_INACTIVE: [409, 'The online store needs an active store'],
  WEB_FULFILLMENT_LOCATION_REQUIRED: [
    409,
    'The online store always sells from one store',
  ],
};

/** The answer of a write: the store, or its refusal. */
function answerOf(
  outcome: LocationView | LocationRefusal,
  created: boolean
): MutationAnswer {
  if (typeof outcome !== 'string') {
    return { status: created ? 201 : 200, body: outcome };
  }
  const [status, title] = REFUSALS[outcome];
  return { status, body: problem(status, title, outcome) };
}

/**
 * Registers the routes of the stores.
 *
 * @param app - Fastify instance.
 * @param deps - Database and clock.
 */
export function registerAdminLocationRoutes(
  app: FastifyInstance,
  deps: AdminLocationsDeps
): void {
  app.get('/v1/admin/locations', async (request) =>
    locationListSchema.parse({
      items: await listLocations(deps.db, request.user as SessionUser),
    })
  );

  app.get('/v1/admin/locations/directory', async () =>
    locationDirectorySchema.parse({
      items: await listActiveLocationDirectory(deps.db),
    })
  );

  app.post('/v1/admin/locations', async (request, reply) => {
    const key = checkIdempotencyKey(request.headers['idempotency-key']);
    if (key.code !== 'IDEMP_KEY_ACCEPTED') {
      return refuse(reply, 400, 'Idempotency-Key required', key.code);
    }
    const body = locationCreateRequestSchema.safeParse(request.body);
    if (!body.success) {
      return refuse(reply, 400, 'Invalid request', 'INVALID_REQUEST');
    }
    return runOnce(deps, request, reply, key.key, async (tx, userId) =>
      answerOf(
        await createLocation(tx, body.data, { userId, ip: request.ip }),
        true
      )
    );
  });

  app.patch('/v1/admin/locations/:id', async (request, reply) => {
    const key = checkIdempotencyKey(request.headers['idempotency-key']);
    if (key.code !== 'IDEMP_KEY_ACCEPTED') {
      return refuse(reply, 400, 'Idempotency-Key required', key.code);
    }
    const params = idParams.safeParse(request.params);
    const body = locationUpdateRequestSchema.safeParse(request.body);
    if (!params.success || !body.success) {
      return refuse(reply, 400, 'Invalid request', 'INVALID_REQUEST');
    }
    return runOnce(deps, request, reply, key.key, async (tx, userId) =>
      answerOf(
        await updateLocation(tx, params.data.id, body.data, {
          userId,
          ip: request.ip,
        }),
        false
      )
    );
  });
}
