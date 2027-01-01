/**
 * Q03 · API contract gate (FC 027 T2.2 and T2.6, ADR 0014).
 *   a) Builds the OpenAPI 3.1 document from the route registry (apps/api/src/contract.ts).
 *   b) Refuses any breaking change against the committed apps/api/openapi.json: a client in
 *      the field must keep working. A real break goes to a new major path, not to /v1.
 *   c) Refuses a committed document that is stale (a compatible change not written yet). The
 *      comparison is by content, so Prettier's layout of the JSON does not matter.
 *   d) Refuses a route without a known permission, or a private route declared public.
 *   e) With a base, refuses a change whose breaks from the document of the branch it started
 *      from are not declared, one for one, in the entries it adds to apps/api/contract-breaks.json
 *      (FC 084 F2): the log cannot be skipped by rewriting the document in the same commit.
 * CLI: `bun scripts/checkApiContract.ts` — exit 0 = in sync · exit 1 = breaking, stale or unguarded.
 *      `bun scripts/checkApiContract.ts --write` — writes the document when the change is compatible,
 *        or breaks exactly what the last entry of the log declares.
 *      `bun scripts/checkApiContract.ts --base <openapi.json> <contract-breaks.json>` — the
 *        document and the log of the base (CI of a pull request and of a push to main).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ROUTE_CONTRACTS } from '../apps/api/src/contract';
import { PERMISSIONS } from '../apps/api/src/lib/permissions';
import {
  countedProblemSchema,
  familyProblemSchema,
  problemSchema,
  refundProblemSchema,
} from '../apps/api/src/lib/problem';
import {
  buildOpenApi,
  judgeContract,
  type OpenApiDocument,
  parseBreakLog,
} from './lib/contractValidation';
import { routePermissionViolations } from './lib/routePermissions';

const DOCUMENT = 'apps/api/openapi.json';
const LOG = 'apps/api/contract-breaks.json';
/** RBAC permission codes (FC 028): the catalog migration 004 seeds, as the API names it. */
const PERMISSION_CATALOG: readonly string[] = PERMISSIONS;

const args = process.argv.slice(2);
const write = args.includes('--write');
const baseAt = args.indexOf('--base');

/** A JSON file, or undefined when it does not exist. */
const readJson = (path: string): unknown =>
  existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;

const next = buildOpenApi(
  ROUTE_CONTRACTS,
  [
    problemSchema,
    refundProblemSchema,
    countedProblemSchema,
    familyProblemSchema,
  ],
  {
    title: 'YĒKORA API',
    version: '1',
  }
);
const text = `${JSON.stringify(next, null, 2)}\n`;
const failures = routePermissionViolations(
  ROUTE_CONTRACTS,
  PERMISSION_CATALOG
).map((violation) => `d) ${violation}`);

const log = parseBreakLog(readJson(LOG));
failures.push(...log.errors.map((error) => `e) ${error}`));

const baseDocument =
  baseAt === -1 ? undefined : (readJson(args[baseAt + 1]) as OpenApiDocument);
const baseLog = parseBreakLog(
  baseAt === -1 ? undefined : readJson(args[baseAt + 2])
);
failures.push(...baseLog.errors.map((error) => `e) base ${error}`));
if (baseAt !== -1 && baseDocument === undefined) {
  console.log('[SKIP] e) no document in the base: nothing to compare against.');
}

const verdict = judgeContract({
  before: (readJson(DOCUMENT) as OpenApiDocument | null) ?? null,
  // Round-trip through JSON so `undefined` fields compare as absent.
  next: JSON.parse(text) as OpenApiDocument,
  log: log.entries,
  write,
  base:
    baseDocument === undefined
      ? null
      : { document: baseDocument, log: baseLog.entries },
});
failures.push(...verdict.failures);
if (verdict.rewrite && failures.length === 0) writeFileSync(DOCUMENT, text);

if (failures.length > 0) {
  console.error('[FAIL] Q03 API contract:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(
  `[OK] Q03 API contract: ${ROUTE_CONTRACTS.length} routes, every one with a permission, OpenAPI 3.1 in sync, no undeclared breaking change.`
);
