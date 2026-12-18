/**
 * API contract tooling (FC 027 Q03, T2.2, ADR 0014): turns the route registry
 * (apps/api/src/contract.ts) into an OpenAPI 3.1 document, and finds the changes between two
 * documents that would break a client already in the field.
 *
 * Breaking means: an operation, a parameter or an answer status disappears; a request starts
 * requiring something new or accepts less (narrower type, enum, bounds or pattern); an answer
 * drops or loosens a property a client reads (removed, no longer required, new type, new enum
 * value, becomes nullable). Adding optional inputs, new operations, new answer properties or
 * wider request bounds is compatible. Pure: the CLI is scripts/checkApiContract.ts.
 *
 * A break the owner signed in a Feature Contract (FC 084 F2) is written in the append-only log
 * apps/api/contract-breaks.json. The log never excuses a run of the same tree: it only lets a
 * change that was declared, one for one, differ from the contract of the branch it started from.
 *
 * @module
 */
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

/** A JSON Schema node, as `z.toJSONSchema` writes it. */
export interface JsonSchema {
  type?: string | string[];
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  [keyword: string]: unknown;
}

/** One OpenAPI parameter. */
interface Parameter {
  name: string;
  in: 'path' | 'query' | 'header';
  required: boolean;
  schema: JsonSchema;
}

/** One OpenAPI operation, as this tool writes it. */
interface Operation {
  summary: string;
  'x-permission': string;
  parameters: Parameter[];
  requestBody?: {
    required: true;
    content: Record<string, { schema: JsonSchema }>;
  };
  responses: Record<
    string,
    { description: string; content: Record<string, { schema: JsonSchema }> }
  >;
}

/** The OpenAPI 3.1 document of the API. */
export interface OpenApiDocument {
  openapi: '3.1.0';
  info: { title: string; version: string };
  paths: Record<string, Record<string, Operation>>;
}

/** The part of a route contract this tool reads (apps/api/src/contract.ts). */
export interface ContractEntry {
  method: string;
  path: string;
  summary: string;
  permission: string;
  request: {
    params?: z.ZodType;
    query?: z.ZodType;
    headers?: z.ZodType;
    body?: z.ZodType;
    rawBody?: true;
  };
  responses: Readonly<Record<number, z.ZodType>>;
  binary?: readonly string[];
}

const PROBLEM_JSON = 'application/problem+json';

const REASONS: Readonly<Record<number, string>> = {
  200: 'OK',
  201: 'Created',
  400: 'Bad Request',
  401: 'Unauthorized',
  404: 'Not Found',
  409: 'Conflict',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/** JSON Schema of a Zod schema, without the `$schema` header nested documents must not carry. */
function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const node = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
  }) as JsonSchema;
  delete node.$schema;
  return node;
}

/** OpenAPI parameters of one object schema (path, query or headers). */
function parameters(
  schema: z.ZodType | undefined,
  location: Parameter['in']
): Parameter[] {
  if (schema === undefined) return [];
  const { properties = {}, required = [] } = jsonSchema(schema, 'input');
  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: location,
    required: location === 'path' || required.includes(name),
    schema: property,
  }));
}

/**
 * Content of one answer: bytes for a binary 200 (one entry per media type), RFC 7807 for a
 * problem, JSON otherwise.
 */
function answerContent(
  route: ContractEntry,
  status: string,
  schema: z.ZodType,
  problems: ReadonlySet<z.ZodType>
): Record<string, { schema: JsonSchema }> {
  if (status === '200' && route.binary) {
    return Object.fromEntries(
      route.binary.map((type) => [
        type,
        { schema: { type: 'string', contentMediaType: type } },
      ])
    );
  }
  return {
    [problems.has(schema) ? PROBLEM_JSON : 'application/json']: {
      schema: jsonSchema(schema, 'output'),
    },
  };
}

/** OpenAPI operation of one route. */
function operation(
  route: ContractEntry,
  problems: ReadonlySet<z.ZodType>
): Operation {
  const { request } = route;
  const body = request.body
    ? { 'application/json': { schema: jsonSchema(request.body, 'input') } }
    : { 'application/json': { schema: {} } };
  return {
    summary: route.summary,
    'x-permission': route.permission,
    parameters: [
      ...parameters(request.params, 'path'),
      ...parameters(request.query, 'query'),
      ...parameters(request.headers, 'header'),
    ],
    ...((request.body ?? request.rawBody) && {
      requestBody: { required: true as const, content: body },
    }),
    responses: Object.fromEntries(
      Object.entries(route.responses).map(([status, schema]) => [
        status,
        {
          description: REASONS[Number(status)] ?? 'Answer',
          content: answerContent(route, status, schema, problems),
        },
      ])
    ),
  };
}

/**
 * Builds the OpenAPI 3.1 document of a route registry.
 *
 * @param routes - The registry, in order.
 * @param problem - The RFC 7807 schema, or every schema that is one (FC 109: the problem of a
 *   refund step extends it), so their answers get `application/problem+json`.
 * @param info - Title and contract version (the API major, not the package version).
 * @returns The document; paths use OpenAPI `{param}` syntax.
 */
export function buildOpenApi(
  routes: readonly ContractEntry[],
  problem: z.ZodType | readonly z.ZodType[],
  info: OpenApiDocument['info']
): OpenApiDocument {
  const problems: ReadonlySet<z.ZodType> = new Set(
    Array.isArray(problem) ? problem : [problem]
  );
  const paths: OpenApiDocument['paths'] = {};
  for (const route of routes) {
    const path = route.path.replace(/:(\w+)/g, '{$1}');
    paths[path] ??= {};
    paths[path][route.method.toLowerCase()] = operation(route, problems);
  }
  return { openapi: '3.1.0', info, paths };
}

/** Which side of the wire a schema describes. */
type Side = 'request' | 'response';

/** The types a node admits, `null` included when it is nullable. */
function typesOf(node: JsonSchema): Set<string> {
  if (node.anyOf) return new Set(node.anyOf.flatMap((n) => [...typesOf(n)]));
  if (node.type === undefined) return new Set(['any']);
  return new Set(Array.isArray(node.type) ? node.type : [node.type]);
}

const isSubset = (small: Set<string>, big: Set<string>) =>
  big.has('any') || [...small].every((value) => big.has(value));

/** Type and enum changes: a request may only widen, an answer may only narrow. */
function typeChanges(
  before: JsonSchema,
  after: JsonSchema,
  side: Side,
  at: string
): string[] {
  const [was, now] = [typesOf(before), typesOf(after)];
  const compatible =
    side === 'request' ? isSubset(was, now) : isSubset(now, was);
  const changes = compatible
    ? []
    : [`${at}: type ${[...was].join('|')} → ${[...now].join('|')}`];
  if (before.enum && after.enum) {
    const [old, next] = [new Set(before.enum), new Set(after.enum)];
    const lost = [...(side === 'request' ? old : next)].filter(
      (value) => !(side === 'request' ? next : old).has(value)
    );
    if (lost.length > 0)
      changes.push(
        `${at}: enum ${side === 'request' ? 'drops' : 'adds'} ${lost.join(', ')}`
      );
  }
  return changes;
}

const LOWER_BOUNDS = ['minimum', 'minLength', 'minItems'] as const;
const UPPER_BOUNDS = ['maximum', 'maxLength', 'maxItems'] as const;

/** Bounds and pattern of a request: raising a minimum or lowering a maximum rejects old input. */
function boundChanges(
  before: JsonSchema,
  after: JsonSchema,
  at: string
): string[] {
  const changes: string[] = [];
  for (const key of LOWER_BOUNDS) {
    if ((after[key] ?? -Infinity) > (before[key] ?? -Infinity))
      changes.push(`${at}: ${key} raised to ${after[key]}`);
  }
  for (const key of UPPER_BOUNDS) {
    if ((after[key] ?? Infinity) < (before[key] ?? Infinity))
      changes.push(`${at}: ${key} lowered to ${after[key]}`);
  }
  if (after.pattern !== undefined && after.pattern !== before.pattern)
    changes.push(`${at}: pattern changed`);
  return changes;
}

/** Property changes of an object, recursively. */
function propertyChanges(
  before: JsonSchema,
  after: JsonSchema,
  side: Side,
  at: string
): string[] {
  const changes: string[] = [];
  const [was, now] = [before.properties ?? {}, after.properties ?? {}];
  const [wasRequired, nowRequired] = [
    new Set(before.required),
    new Set(after.required),
  ];
  for (const [name, node] of Object.entries(was)) {
    const next = now[name];
    if (next === undefined) changes.push(`${at}.${name}: removed`);
    else changes.push(...schemaChanges(node, next, side, `${at}.${name}`));
  }
  for (const name of Object.keys(now)) {
    const breaks =
      side === 'request'
        ? nowRequired.has(name) && !wasRequired.has(name)
        : wasRequired.has(name) && !nowRequired.has(name) && name in was;
    if (breaks)
      changes.push(
        `${at}.${name}: ${side === 'request' ? 'now required' : 'no longer always present'}`
      );
  }
  return changes;
}

/**
 * Breaking changes between two versions of one schema.
 *
 * @param before - Schema in the published contract.
 * @param after - Schema in the new contract.
 * @param side - `request` when clients send it, `response` when they read it.
 * @param at - Location for the messages.
 * @returns One message per breaking change; empty when compatible.
 */
export function schemaChanges(
  before: JsonSchema,
  after: JsonSchema,
  side: Side,
  at: string
): string[] {
  return [
    ...typeChanges(before, after, side, at),
    ...(side === 'request' ? boundChanges(before, after, at) : []),
    ...propertyChanges(before, after, side, at),
    ...(before.items && after.items
      ? schemaChanges(before.items, after.items, side, `${at}[]`)
      : []),
  ];
}

/** Changes of the parameters: removed, narrowed, or newly required. */
function parameterChanges(
  before: Operation,
  after: Operation,
  at: string
): string[] {
  const changes: string[] = [];
  const key = (p: Parameter) => `${p.in}:${p.name}`;
  const next = new Map(after.parameters.map((p) => [key(p), p]));
  for (const parameter of before.parameters) {
    const now = next.get(key(parameter));
    const where = `${at} ${parameter.in} ${parameter.name}`;
    if (now === undefined) changes.push(`${where}: removed`);
    else
      changes.push(
        ...schemaChanges(parameter.schema, now.schema, 'request', where)
      );
  }
  const old = new Set(before.parameters.map(key));
  for (const parameter of after.parameters) {
    if (parameter.required && !old.has(key(parameter)))
      changes.push(
        `${at} ${parameter.in} ${parameter.name}: new required parameter`
      );
  }
  return changes;
}

/** Changes of each schema a media-type map holds (a request body or one answer). */
function contentChanges(
  before: Record<string, { schema: JsonSchema }>,
  after: Record<string, { schema: JsonSchema }> | undefined,
  side: Side,
  at: string
): string[] {
  return Object.entries(before).flatMap(([mime, { schema }]) => {
    const now = after?.[mime]?.schema;
    return now === undefined
      ? [`${at} ${mime}: removed`]
      : schemaChanges(schema, now, side, at);
  });
}

/** Breaking changes of one operation that exists in both documents. */
function operationChanges(
  before: Operation,
  after: Operation,
  at: string
): string[] {
  return [
    ...parameterChanges(before, after, at),
    ...contentChanges(
      before.requestBody?.content ?? {},
      after.requestBody?.content,
      'request',
      `${at} body`
    ),
    ...Object.entries(before.responses).flatMap(([status, answer]) =>
      contentChanges(
        answer.content,
        after.responses[status]?.content,
        'response',
        `${at} ${status}`
      )
    ),
  ];
}

/**
 * Breaking changes from a published contract to a new one (T2.2).
 *
 * @param before - The committed document (apps/api/openapi.json).
 * @param after - The document built from the registry now.
 * @returns One message per breaking change; empty when every client keeps working.
 */
export function breakingChanges(
  before: OpenApiDocument,
  after: OpenApiDocument
): string[] {
  const changes: string[] = [];
  for (const [path, methods] of Object.entries(before.paths)) {
    for (const [method, operationBefore] of Object.entries(methods)) {
      const at = `${method.toUpperCase()} ${path}`;
      const operationAfter = after.paths[path]?.[method];
      if (operationAfter === undefined) changes.push(`${at}: removed`);
      else
        changes.push(...operationChanges(operationBefore, operationAfter, at));
    }
  }
  return changes;
}

/** One deliberate break of the contract, signed in a Feature Contract. */
const breakEntrySchema = z
  .strictObject({
    /** The Feature Contract that signed it, e.g. `084_FC`. */
    fc: z.string().regex(/^\d{3}_FC$/),
    /** The day it was signed, `YYYY-MM-DD`. */
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Why the clients may break, in at least ten characters. */
    reason: z.string().min(10),
    /** The exact messages of {@link breakingChanges} the change causes. */
    breaks: z.array(z.string().min(1)).min(1),
  })
  .refine((entry) => new Set(entry.breaks).size === entry.breaks.length, {
    message: 'a break is named twice',
  });

/** One entry of apps/api/contract-breaks.json. */
export type BreakEntry = z.infer<typeof breakEntrySchema>;

/**
 * Reads apps/api/contract-breaks.json: a list of entries, each with its Feature Contract, day,
 * reason and the exact breaks it declares.
 *
 * @param raw - The parsed JSON, or undefined when the file does not exist (an empty log).
 * @returns The entries and, when the file is not well formed, one message per fault.
 */
export function parseBreakLog(raw: unknown): {
  entries: BreakEntry[];
  errors: string[];
} {
  if (raw === undefined) return { entries: [], errors: [] };
  const parsed = z.array(breakEntrySchema).safeParse(raw);
  if (parsed.success) return { entries: parsed.data, errors: [] };
  return {
    entries: [],
    errors: parsed.error.issues.map(
      (issue) =>
        `contract-breaks.json ${issue.path.join('.')}: ${issue.message}`
    ),
  };
}

/**
 * Compares the breaks a change causes with those it declares: they must be the same set.
 *
 * @param actual - What {@link breakingChanges} found.
 * @param declared - What the log names for this change.
 * @returns One message per break nobody declared and per declared break that did not happen.
 */
export function breakMismatches(
  actual: readonly string[],
  declared: readonly string[]
): string[] {
  return [
    ...actual
      .filter((change) => !declared.includes(change))
      .map((change) => `undeclared breaking change: ${change}`),
    ...declared
      .filter((change) => !actual.includes(change))
      .map((change) => `dead break entry (it does not happen): ${change}`),
  ];
}

/**
 * The entries a change adds to the log. The log only grows: what the base already held must
 * come back untouched and in the same order.
 *
 * @param base - The log of the branch the change started from.
 * @param head - The log of the change.
 * @returns The entries it adds, and one message when it edited or removed a registered one.
 */
export function addedBreakEntries(
  base: readonly BreakEntry[],
  head: readonly BreakEntry[]
): { added: BreakEntry[]; errors: string[] } {
  const kept = base.every((entry, index) =>
    isDeepStrictEqual(entry, head[index])
  );
  return kept
    ? { added: head.slice(base.length), errors: [] }
    : {
        added: [],
        errors: [
          'a registered break entry was edited or removed: the log only grows',
        ],
      };
}

/** What the gate judges: the committed document, the contract of the tree, the log and the base. */
interface ContractCase {
  /** The committed apps/api/openapi.json, or null when it does not exist. */
  before: OpenApiDocument | null;
  /** The document built from the registry now, as JSON (so `undefined` fields are absent). */
  next: OpenApiDocument;
  /** The log of the tree. */
  log: readonly BreakEntry[];
  /** Whether the run may rewrite the document (`--write`). */
  write: boolean;
  /** The document and the log of the branch the change started from, or null without one. */
  base: { document: OpenApiDocument; log: readonly BreakEntry[] } | null;
}

/** The committed document against the contract of the same tree, with the one exception `--write` has. */
function judgeDocument(input: Omit<ContractCase, 'base'>): {
  failures: string[];
  rewrite: boolean;
} {
  const { before, next, log, write } = input;
  if (before === null) {
    return write
      ? { failures: [], rewrite: true }
      : {
          failures: [
            'a) apps/api/openapi.json is missing: run with --write and commit it',
          ],
          rewrite: false,
        };
  }
  const actual = breakingChanges(before, next);
  if (actual.length === 0) {
    if (isDeepStrictEqual(before, next))
      return { failures: [], rewrite: false };
    return write
      ? { failures: [], rewrite: true }
      : {
          failures: [
            'c) apps/api/openapi.json is stale: run with --write and commit it',
          ],
          rewrite: false,
        };
  }
  if (!write) {
    return {
      failures: actual.map((change) => `b) breaking: ${change}`),
      rewrite: false,
    };
  }
  const mismatches = breakMismatches(actual, log.at(-1)?.breaks ?? []);
  return {
    failures: mismatches.map((message) => `b) ${message}`),
    rewrite: mismatches.length === 0,
  };
}

/** The breaks from the document of the base against the entries the change adds to the log. */
function judgeBase(
  base: NonNullable<ContractCase['base']>,
  next: OpenApiDocument,
  log: readonly BreakEntry[]
): string[] {
  const { added, errors } = addedBreakEntries(base.log, log);
  return [
    ...errors.map((message) => `e) ${message}`),
    ...breakMismatches(
      breakingChanges(base.document, next),
      added.flatMap((entry) => entry.breaks)
    ).map((message) => `e) against the base: ${message}`),
  ];
}

/**
 * The verdict of the contract gate (Q03).
 *
 * - A run of the same tree has no exceptions: any break between the committed document and the
 *   contract fails, as it always did.
 * - `--write` may rewrite the document across a break only if it equals, one for one, the last
 *   entry of the log.
 * - With a base, the breaks from the base document to the contract must equal, one for one, the
 *   entries the change adds to the log: rewriting the document without declaring it fails.
 *
 * @param input - The document, the contract, the log, whether to write and the base.
 * @returns The failures and whether the document must be rewritten.
 */
export function judgeContract(input: ContractCase): {
  failures: string[];
  rewrite: boolean;
} {
  const { base, next, log } = input;
  const verdict = judgeDocument(input);
  return {
    failures: [
      ...verdict.failures,
      ...(base === null ? [] : judgeBase(base, next, log)),
    ],
    rewrite: verdict.rewrite,
  };
}
