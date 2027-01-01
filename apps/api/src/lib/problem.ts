/**
 * RFC 7807 problem details (FC 008, ADR 0006 R5): every error leaves the API as
 * `application/problem+json` with a status, a short title and an optional detail. Never a stack
 * trace, an SQL message or a server path (OWASP A05).
 *
 * FC 027: the schema of that body is part of the API contract (contract.ts, apps/api/openapi.json).
 *
 * @module
 */
import { z } from 'zod';
import {
  processorErrorSchema,
  type ProcessorErrorBody,
} from '../../../../lib/account/returnTypes';

/** Body of an RFC 7807 response; also the error answer of the API contract. */
export const problemSchema = z.object({
  /** Problem type; `about:blank` means "see the status". */
  type: z.string(),
  /** Short, human-readable summary. */
  title: z.string(),
  /** HTTP status code. */
  status: z.number().int(),
  /** Optional explanation safe to show to clients. */
  detail: z.string().optional(),
});

/**
 * The problem of a step of a refund (FC 109): the same body, plus what the payment processor said
 * when the call failed. Only the routes that call the processor (prepare and confirm) answer it.
 */
export const refundProblemSchema = problemSchema.extend({
  /** A failed refund call: what the processor said, sanitized. */
  processorError: processorErrorSchema.optional(),
});

/** The 409 of a property or a value: also how many products stand in the way (FC 147, FC 148). */
export const countedProblemSchema = problemSchema.extend({
  productCount: z.number().int().min(1).optional(),
});

/**
 * The 409 and the 422 of a family and of its variants (FC 148): the units someone counts on, to
 * accept them (T1.4), or the variant that cannot be saved and why.
 */
export const familyProblemSchema = problemSchema.extend({
  reservedUnits: z.number().int().min(0).optional(),
  stockUnits: z.number().int().min(0).optional(),
  inTransitUnits: z.number().int().min(0).optional(),
  /** The variant. */
  sku: z.string().optional(),
  /** The language in which its name is too long. */
  locale: z.enum(['es-MX', 'en']).optional(),
  /** What it fails of T1.1: its type, its return, its values or its key. */
  reason: z.enum(['type', 'return', 'axis', 'key']).optional(),
});

/** Body of an RFC 7807 response, with the processor's words on a failed refund call. */
type Problem = z.infer<typeof refundProblemSchema>;

/** Content type of every error response. */
export const PROBLEM_TYPE = 'application/problem+json';

/**
 * Builds a problem body.
 *
 * @param status - HTTP status code.
 * @param title - Short summary.
 * @param detail - Optional client-safe explanation.
 * @param processorError - What the processor said when a refund call failed (FC 109), if any.
 * @returns The RFC 7807 body.
 */
export function problem(
  status: number,
  title: string,
  detail?: string,
  processorError?: ProcessorErrorBody
): Problem {
  const body: Problem =
    detail === undefined
      ? { type: 'about:blank', title, status }
      : { type: 'about:blank', title, status, detail };
  return processorError === undefined ? body : { ...body, processorError };
}
