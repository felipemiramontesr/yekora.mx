/**
 * Workflow rules of the R1 safeguard (FC 008, truth table T1.2): pure functions over workflow
 * text, applied by scripts/checkPipelineIntegrity.ts (A08).
 *
 * The migrations runner is a self-hosted machine with database access in a public repository,
 * so the rules are structural and checked on every push:
 * - db-migrations.yml is triggered by `workflow_dispatch` only, runs in `production-db` and
 *   checks the actor;
 * - every action it uses is pinned by full commit SHA;
 * - only db-migrations.yml and sandbox-purge.yml (FC 098) mention `self-hosted`, each under its
 *   own rules, so no other path reaches that machine.
 *
 * The other rules read the text, so they cannot see that a file is not valid YAML; GitHub then
 * refuses the whole workflow on every push. {@link yamlSyntaxViolations} parses each file first.
 *
 * @module
 */
import { parse, parseDocument } from 'yaml';
import { SSH_NETWORK_PATTERN, SSH_REFUSAL_PATTERN } from './sshConnectGate';

/**
 * Parse errors of a workflow or Dependabot file, duplicate keys included: GitHub refuses such a
 * file outright (run 41374309856: a second `timeout-minutes` left db-migrations.yml unusable).
 *
 * @param text - File text.
 * @returns One message per parse error, with its line; empty when the YAML is valid.
 */
export function yamlSyntaxViolations(text: string): string[] {
  return parseDocument(text, { uniqueKeys: true }).errors.map(
    (error) => `invalid YAML: ${error.message.split('\n')[0]}`
  );
}

/**
 * Events under the top-level `on:` key, in both YAML forms (`on: push`, `on: [a, b]` or a
 * block of keys).
 *
 * @param workflow - Workflow file text.
 * @returns Event names, in order of appearance.
 */
export function workflowTriggers(workflow: string): string[] {
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith('on:'));
  if (start === -1) return [];
  const inline = lines[start].slice(3).trim();
  if (inline) {
    return inline
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((event) => event.trim())
      .filter(Boolean);
  }
  const events: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break; // next top-level key
    const key = /^ {2}([\w-]+):/.exec(line)?.[1];
    if (key) events.push(key);
  }
  return events;
}

/**
 * `uses:` references that are not pinned by a full 40-character commit SHA.
 *
 * @param workflow - Workflow file text.
 */
export function unpinnedActions(workflow: string): string[] {
  return workflow
    .split(/\r?\n/)
    .map((line) => /^(?:- )?uses: *(\S+)/.exec(line.trim())?.[1])
    .filter((uses): uses is string => uses !== undefined)
    .filter((uses) => !/@[0-9a-f]{40}$/.test(uses));
}

/**
 * Whether a workflow targets a self-hosted runner anywhere (comments excluded).
 *
 * @param workflow - Workflow file text.
 */
export function mentionsSelfHosted(workflow: string): boolean {
  return workflow
    .split(/\r?\n/)
    .some((line) => line.split('#')[0].includes('self-hosted'));
}

/**
 * Violations of the always-on API checks of deploy.yml (FC 009 F0 · K-13). The F5 bootstrap
 * switch `vars.API_LIVE` let the API smoke test and the catalog read be skipped without failing;
 * it is retired, and nothing may make those two steps conditional again.
 *
 * @param workflow - Text of deploy.yml.
 * @returns Human-readable violations; empty when conformant.
 */
export function deployWorkflowViolations(workflow: string): string[] {
  const violations: string[] = [];
  // Code only: a comment may tell the history of the switch.
  const code = workflow.split(/\r?\n/).map((line) => line.split('#')[0]);
  if (code.some((line) => line.includes('API_LIVE'))) {
    violations.push('the retired API_LIVE switch is back (K-13)');
  }
  const lines = workflow.split(/\r?\n/).map((line) => line.trim());
  const smoke = lines.indexOf(
    '- name: 🔥 Smoke test — apiv1.yekora.mx serves this commit'
  );
  if (smoke === -1) {
    violations.push('the apiv1.yekora.mx smoke test is missing');
  } else if (
    lines.slice(smoke + 1, smoke + 4).some((line) => line.startsWith('if:'))
  ) {
    violations.push('the apiv1.yekora.mx smoke test must not be conditional');
  }
  // FC 107 F2: the catalog comes from catalog-data, read and proven by fetchCatalogSnapshot.ts.
  if (
    !lines.includes(
      `run: ${FETCH_SNAPSHOT} "$RUNNER_TEMP/catalog-snapshot.json"`
    )
  ) {
    violations.push(
      'the site build must always read the catalog from catalog-data (scripts/fetchCatalogSnapshot.ts)'
    );
  }
  violations.push(
    ...stageOneViolations(workflow),
    ...drDrillViolations(workflow),
    ...concurrencyViolations(workflow),
    ...e2eMatrixViolations(workflow),
    ...jobTimeoutViolations(workflow, DEPLOY_TIMEOUTS),
    ...boundedNetworkViolations(workflow),
    ...deployMaintenanceViolations(workflow),
    ...productionMediaViolations(workflow)
  );
  return violations;
}

/** FC 105 F3b: the step of site-build that refuses the fixture's photos in `out/`. */
const NO_FIXTURE_MEDIA = 'run: test ! -e out/v1/media';

/**
 * FC 105 F3b (A08): the production site reads its photos from the API. Its build may not set
 * `NEXT_PUBLIC_MEDIA_ORIGIN`, and it checks that `out/` carries no `v1/media/` (the folder only a
 * build of the E2E fixture publishes) before it uploads the site.
 *
 * @param workflow - Text of deploy.yml.
 * @returns Human-readable violations; empty when conformant.
 */
function productionMediaViolations(workflow: string): string[] {
  const block = jobBlocks(workflow).get('site-build');
  if (block === undefined) return [];
  const code = codeOf(block);
  const violations: string[] = [];
  if (code.some((line) => line.includes('NEXT_PUBLIC_MEDIA_ORIGIN'))) {
    violations.push(
      'the production site build must not set NEXT_PUBLIC_MEDIA_ORIGIN (FC 105 F3b)'
    );
  }
  const check = code.findIndex((line) => line.trim() === NO_FIXTURE_MEDIA);
  const upload = code.findIndex((line) =>
    line.includes('- name: Upload the production site')
  );
  if (check === -1 || (upload !== -1 && check > upload)) {
    violations.push(
      `the production site build must run "${NO_FIXTURE_MEDIA}" before it uploads out/ (FC 105 F3b)`
    );
  }
  return violations;
}

/** FC 099 F2: the condition of both maintenance steps; nothing else may open a window. */
const MAINTENANCE_IF = 'if: ${{ inputs.maintenance_window == true }}';

/** FC 099 F2: the token reaches the script as a variable, never pasted into its command. */
const MAINTENANCE_TOKEN_ENV =
  'MAINTENANCE_DEPLOY_TOKEN: ${{ secrets.MAINTENANCE_DEPLOY_TOKEN }}';

/**
 * FC 099 F2 (T2.6): the deploy window is opt-in. A dispatch input `maintenance_window` (boolean,
 * off by default); in api-release, `toggleDeployMaintenance.ts start` before the bundle is pushed
 * and `end` after the smoke, each only under that input and with the token from the secrets.
 */
function deployMaintenanceViolations(workflow: string): string[] {
  const violations: string[] = [];
  const lines = workflow.split(/\r?\n/).map((line) => line.trim());
  const input = lines.indexOf('maintenance_window:');
  if (
    input === -1 ||
    lines[input + 2] !== 'type: boolean' ||
    lines[input + 3] !== 'default: false'
  ) {
    violations.push(
      'the maintenance_window dispatch input must be a boolean that defaults to false'
    );
  }
  const release = codeOf(jobBlocks(workflow).get('api-release') ?? []).map(
    (line) => line.trim()
  );
  const publish = release.indexOf('- name: Publish to the api-release branch');
  const smoke = release.indexOf(
    '- name: 🔥 Smoke test — apiv1.yekora.mx serves this commit'
  );
  for (const [action, where] of [
    ['start', (at: number) => at < publish],
    ['end', (at: number) => at > smoke],
  ] as const) {
    const run = release.indexOf(
      `run: bun scripts/toggleDeployMaintenance.ts ${action}`
    );
    if (run === -1 || !where(run)) {
      violations.push(
        `api-release must run toggleDeployMaintenance.ts ${action} ${action === 'start' ? 'before the publish' : 'after the smoke'}`
      );
      continue;
    }
    const name = release
      .slice(0, run)
      .findLastIndex((line) => line.startsWith('- name:'));
    const block = release.slice(name, run);
    if (
      !block.includes(MAINTENANCE_IF) ||
      !block.includes(MAINTENANCE_TOKEN_ENV)
    ) {
      violations.push(
        `the maintenance ${action} step must run only under maintenance_window, with the token from the secrets`
      );
    }
  }
  return violations;
}

/** FC 090 T1.1: the name of the restore drill step of `database-validation`. */
const DR_DRILL_STEP =
  '- name: 🛡️ DR Restore Drill (RTO ≤ 15 min + media_blobs SHA-256)';

/** The fewest images the drill must carry across (FC 090 T2.2, `--min-media 6`). */
const DR_MIN_MEDIA = 6;

/**
 * What the drill step must hold: the 11.8.9 tools through docker exec, a database of its own
 * migrated from scratch (yekora_ci keeps what the SQL tests left), the seed and the verdict.
 */
const DR_DRILL_COMMANDS = [
  'MARIADB_CONTAINER: ${{ job.services.mariadb.id }}',
  'DB_NAME: yekora_dr',
  'RESTORE_DB_NAME: yekora_restore',
  'bun scripts/migrateDb.ts',
  'exec docker exec -i -e MYSQL_PWD',
  'bun scripts/seedDrFixture.ts',
  "grep -qx '\\[DR_DRILL_CERTIFIED\\]' drill.log",
];

/**
 * FC 090 T2.5: `database-validation` runs the restore drill on MariaDB 11.8.9, unconditional and
 * never allowed to fail, with `--rehearse` and at least six images; and the API release carries
 * the hourly backup the cron of Hostinger runs.
 */
function drDrillViolations(workflow: string): string[] {
  const blocks = jobBlocks(workflow);
  const block = (blocks.get('database-validation') ?? []).map((line) =>
    line.trim()
  );
  const start = block.indexOf(DR_DRILL_STEP);
  if (start === -1)
    return ['database-validation must run the DR Restore Drill step (FC 090)'];
  const next = block.findIndex(
    (line, index) => index > start && line.startsWith('- ')
  );
  const step = block.slice(start + 1, next === -1 ? block.length : next);
  const violations: string[] = [];
  if (
    step.some(
      (line) => line.startsWith('if:') || line.startsWith('continue-on-error:')
    )
  ) {
    violations.push(
      'the DR Restore Drill must be unconditional and never allowed to fail'
    );
  }
  const minMedia = step
    .map((line) => /--rehearse --min-media (\d+)\b/.exec(line)?.[1])
    .find((value) => value !== undefined);
  if (minMedia === undefined || Number(minMedia) < DR_MIN_MEDIA) {
    violations.push(
      `the DR Restore Drill must run restoreDbBackup.ts --rehearse --min-media ${DR_MIN_MEDIA} or more`
    );
  }
  for (const command of DR_DRILL_COMMANDS) {
    if (!step.some((line) => line.includes(command)))
      violations.push(`the DR Restore Drill must hold: ${command}`);
  }
  const release = (blocks.get('api-release') ?? []).join('\n');
  if (
    !release.includes('--outfile apps/api/dist/hourlyBackup.mjs') ||
    !release.includes('apps/api/dist/hourlyBackup.mjs release/')
  ) {
    violations.push(
      'api-release must bundle scripts/hourlyBackup.ts and publish hourlyBackup.mjs'
    );
  }
  return violations;
}

/** The line that keeps the hourly check off until Ω activates the cron (FC 090 F2). */
const RPO_ACTIVATION = "if: vars.DR_HOURLY_BACKUP_ACTIVE == 'true'";

/** What the hourly check must hold, line by line. */
const RPO_CHECK_LINES = [
  "- cron: '15 * * * *'",
  'run: rm -f ~/.ssh/yekora_backup',
  'retention-days: 3',
  'BACKUP_SSH_PRIVATE_KEY: ${{ secrets.BACKUP_SSH_PRIVATE_KEY }}',
  '- name: 🛡️ A1 probe — the key only reads the backup folder',
];

/**
 * Every violation of the hourly RPO check (FC 090 T2.4, T2.5, A08). It runs on a schedule or by
 * hand on GitHub's Ubuntu only, with pinned actions; it decides T1.2 with the tested script; it
 * reads the backups with their own read-only key (never the deploy key) against the pinned host
 * key; it never holds a private key of the backups nor lets a step fail quietly.
 *
 * @param workflow - Text of backup-rpo-check.yml.
 * @returns Human-readable violations; empty when conformant.
 */
export function backupRpoCheckViolations(workflow: string): string[] {
  const violations: string[] = [];
  const triggers = workflowTriggers(workflow).sort((a, b) =>
    a.localeCompare(b)
  );
  if (triggers.join() !== 'schedule,workflow_dispatch') {
    violations.push(
      `triggers must be schedule and workflow_dispatch, found: ${triggers.join(', ') || 'none'}`
    );
  }
  const runners = [...jobRunners(workflow).values()];
  if (runners.length === 0 || runners.some((r) => r !== 'ubuntu-24.04')) {
    violations.push('every job must run on ubuntu-24.04');
  }
  if (mentionsSelfHosted(workflow)) {
    violations.push('it must never target a self-hosted runner');
  }
  for (const uses of unpinnedActions(workflow)) {
    violations.push(`${uses} is not pinned by full commit SHA`);
  }
  const code = workflow.split(/\r?\n/).map((line) => line.split('#')[0]);
  const lines = code.map((line) => line.trim());
  if (
    !lines.some((line) =>
      line.startsWith('bun scripts/hourlyBackup.ts --verify')
    )
  ) {
    violations.push(
      'it must decide T1.2 with scripts/hourlyBackup.ts --verify'
    );
  }
  for (const needle of RPO_CHECK_LINES) {
    if (!lines.includes(needle)) violations.push(`it must hold: ${needle}`);
  }
  if (!lines.includes(RPO_ACTIVATION)) {
    violations.push(`the rpo-check job must be gated by ${RPO_ACTIVATION}`);
  }
  if (!code.some((line) => line.includes('StrictHostKeyChecking=yes'))) {
    violations.push(
      'SSH must check the pinned host key (StrictHostKeyChecking=yes)'
    );
  }
  for (const forbidden of [
    'secrets.SSH_PRIVATE_KEY',
    'RESTORE_PRIVATE_KEY',
    'RESTORE_BACKUP_KEY',
    'continue-on-error',
  ]) {
    if (code.some((line) => line.includes(forbidden)))
      violations.push(`it must never use ${forbidden}`);
  }
  violations.push(...jobTimeoutViolations(workflow, { 'rpo-check': 10 }));
  return violations;
}

/**
 * FC 026 Enmienda 8: up to 60 s for Apache, then one last curl outside the loop, which fails the
 * step if Apache never answered (a loop that ends in `sleep` would exit 0). Replaces wait-on.
 */
const APACHE_PROBE = [
  'seq 1 30',
  'sleep 2',
  'curl -fsS http://localhost:3100',
  'done; curl -fsS http://localhost:3100',
];

/**
 * The verification jobs of deploy.yml's first stage and what each must run (FC 025 T1.1–T1.2,
 * FC 026 T2 JobCommands): one job per piece of work, so a job that exists without its command
 * fails A08 instead of passing green.
 */
const STAGE_ONE_JOBS: Readonly<Record<string, readonly string[]>> = {
  'static-analysis': [
    'bun run lint',
    'bun run typecheck',
    'tsc-result.json',
    'bun run check:tsdoc',
    // FC 027 T2.4/T2.5: static export, SPA fallbacks and mail only through the outbox.
    'bun scripts/checkPlatformGuards.ts',
  ],
  'dependency-audit': ['bun scripts/dependencyAuditGate.ts'],
  'frontend-validation': ['vitest run --config vitest.frontend.config.ts'],
  'tooling-validation': ['vitest run --config vitest.tooling.config.ts'],
  'backend-validation': [
    'bun run --cwd apps/api build',
    // FC 027 T2.2/T2.6 (Q03): OpenAPI in sync, no breaking change, every route guarded.
    'bun scripts/checkApiContract.ts',
    // FC 084 F2: and compared with the document and the log of the base of the change.
    'git show "$BASE_SHA:apps/api/contract-breaks.json"',
    '--base $RUNNER_TEMP/base-openapi.json',
    'vitest run --config vitest.backend.config.ts --coverage',
  ],
  'database-validation': [
    'image: mariadb:11.8.9',
    'bun scripts/migrateDb.ts',
    'dbParityCheck.ts --expect',
    'vitest run --config vitest.db.config.ts',
  ],
  'security-scan': [
    'trufflesecurity/trufflehog@',
    'extra_args: --only-verified',
  ],
  'sonar-scan': [
    'bun run test:coverage',
    'node tools/verify-sonar-spotless.mjs',
  ],
  // FC 026 Enmienda 10: the production site, built at t = 0 for the deploy; FC 107 F2: from
  // catalog-data, never apiv1.yekora.mx.
  'site-build': [
    'bun scripts/fetchCatalogSnapshot.ts --out "$RUNNER_TEMP/catalog-snapshot.json"',
    'CATALOG_SNAPSHOT_FILE: ${{ runner.temp }}/catalog-snapshot.json',
    'bun run build',
    'name: prod-static-out',
  ],
  'e2e-build': [
    'playwright.local.config.ts',
    'smoke.spec.ts',
    'CATALOG_FIXTURE: e2e/fixtures/catalog.json',
    'bun run build',
    'name: e2e-static-out',
  ],
  'e2e-validation': [
    'name: e2e-static-out',
    'actions/cache@',
    '~/.cache/ms-playwright',
    '.playwright-version',
    // FC 026 Enmienda 10: WebKit's Linux packages kept between runs (restore, then backup).
    '/home/runner/apt-cache',
    'webkit-apt',
    'sudo cp -n /home/runner/apt-cache/*.deb /var/cache/apt/archives/',
    'sudo cp -n /var/cache/apt/archives/*.deb /home/runner/apt-cache/',
    'sudo chown -R runner:docker /home/runner/apt-cache',
    // FC 121 (A08 t): the Apache image comes from its pinned digest, never a loose tag.
    '"$HTTPD_IMAGE"',
    ...APACHE_PROBE,
    'playwright test --config=playwright.local.config.ts --project=${{ matrix.project }} --shard=${{ matrix.shard }}',
    // FC 043 T0.1: the Web Vitals budget, alone with one worker on the Android project.
    "E2E_PERF: '1'",
    'playwright test --config=playwright.local.config.ts --project=mobile-chrome --workers=1 e2e/perf.spec.ts',
  ],
  // FC 091 T1.1 + T1.2: what search engines read from out/ and what a phone measures, on the
  // build of the E2E suites served by Apache, apart from the site's unit tests.
  'seo-lighthouse': [
    'name: e2e-static-out',
    'bun scripts/verifySeoOut.ts out',
    // FC 121 (A08 t): the Apache image comes from its pinned digest, never a loose tag.
    '"$HTTPD_IMAGE"',
    ...APACHE_PROBE,
    'playwright install --with-deps chromium',
    'bun scripts/runSeoLighthouse.ts http://localhost:3100',
  ],
  'e2e-stack-validation': [
    'image: mariadb:11.8.9',
    'bun scripts/migrateDb.ts',
    'bun scripts/seedE2eStack.ts',
    'actions/cache@',
    '~/.cache/ms-playwright',
    '.playwright-version',
    'http://127.0.0.1:3001/health',
    '.status == "ok" and .db == "connected"',
    'CATALOG_API_URL: http://127.0.0.1:3001',
    // FC 121 (A08 t): the Apache image comes from its pinned digest, never a loose tag.
    '"$HTTPD_IMAGE"',
    ...APACHE_PROBE,
    'playwright test --config=playwright.stack.config.ts',
  ],
};

/** The eight E2E shards (FC 026 Enmienda 10): WebKit, the slowest engine, in four. */
const E2E_SHARDS = [
  "{ project: 'chromium', shard: '1/2' }",
  "{ project: 'chromium', shard: '2/2' }",
  "{ project: 'webkit', shard: '1/4' }",
  "{ project: 'webkit', shard: '2/4' }",
  "{ project: 'webkit', shard: '3/4' }",
  "{ project: 'webkit', shard: '4/4' }",
  "{ project: 'mobile-chrome', shard: '1/2' }",
  "{ project: 'mobile-chrome', shard: '2/2' }",
];

/** Jobs global-certification must wait for before any release (FC 026 T1.4). */
const CERTIFIED_JOBS = [
  'static-analysis',
  'dependency-audit',
  'frontend-validation',
  'tooling-validation',
  'backend-validation',
  'database-validation',
  'security-scan',
  'e2e-validation',
  'seo-lighthouse',
  'e2e-stack-validation',
  'sonar-scan',
];

/** What each E2E job may wait for (FC 026 T2): never the Frontend job. */
const E2E_NEEDS: Readonly<Record<string, string>> = {
  // FC 116: publish-mode says first whether the run is a full one.
  'e2e-build': 'publish-mode',
  'e2e-validation': 'e2e-build',
  'seo-lighthouse': 'e2e-build',
  'e2e-stack-validation': 'publish-mode',
};

/** One stage-one job: present, switched on, on GitHub's Ubuntu and running its commands. */
function jobViolations(
  job: string,
  block: readonly string[] | undefined,
  required: readonly string[]
): string[] {
  if (block === undefined) return [`the ${job} job is missing`];
  const violations: string[] = [];
  if (block.some((line) => /^ {4}if:\s*false\b/.test(line))) {
    violations.push(`the ${job} job is switched off (if: false)`);
  }
  if (!block.includes('    runs-on: ubuntu-24.04')) {
    violations.push(`the ${job} job must run on ubuntu-24.04`);
  }
  for (const step of required) {
    if (!block.some((line) => line.includes(step))) {
      violations.push(`the ${job} job must run: ${step}`);
    }
  }
  return violations;
}

/** Code of a job, without comments. */
const codeOf = (block: readonly string[]) =>
  block.map((line) => line.split('#')[0]);

/**
 * FC 025 and FC 026: one job per piece of work, each named for what it runs and holding its own
 * command; none switched off; all on GitHub's Ubuntu. Frontend runs the site only, in one job;
 * E2E never waits for it; the certification waits for every verification job.
 */
function stageOneViolations(workflow: string): string[] {
  const blocks = jobBlocks(workflow);
  const violations = Object.entries(STAGE_ONE_JOBS).flatMap(([job, required]) =>
    jobViolations(job, blocks.get(job), required)
  );
  const frontend = codeOf(blocks.get('frontend-validation') ?? []);
  if (
    frontend.some(
      (line) => line.includes('apps/api') || line.includes('scripts/')
    )
  ) {
    violations.push(
      'the frontend-validation job must test the site only (no apps/api, no scripts/)'
    );
  }
  if (frontend.some((line) => /^ {4}strategy:/.test(line))) {
    violations.push(
      'the frontend-validation job must be one job, without a matrix'
    );
  }
  for (const [job, expected] of Object.entries(E2E_NEEDS)) {
    const needs = jobNeeds(blocks.get(job) ?? []).join(', ');
    if (blocks.has(job) && needs !== expected) {
      violations.push(
        `the ${job} job must wait for ${expected || 'nothing'}, found: ${needs || 'nothing'}`
      );
    }
  }
  const waited = new Set(jobNeeds(blocks.get('global-certification') ?? []));
  const missing = CERTIFIED_JOBS.filter((job) => !waited.has(job));
  if (missing.length > 0) {
    violations.push(
      `global-certification must wait for: ${missing.join(', ')}`
    );
  }
  return violations;
}

/**
 * FC 026 T2: only a pull request cancels its own older run; a push to main is never cancelled,
 * and the release and deploy jobs keep their own non-cancelling groups.
 */
/** FC 026 Enmienda 9: the exact ceiling of every job of deploy.yml (GitHub's default is 360). */
const DEPLOY_TIMEOUTS: Readonly<Record<string, number>> = {
  'publish-mode': 5,
  'catalog-lighthouse': 15,
  'static-analysis': 15,
  'dependency-audit': 15,
  'frontend-validation': 15,
  'tooling-validation': 15,
  'backend-validation': 15,
  'database-validation': 15,
  'security-scan': 15,
  'sonar-scan': 15,
  'e2e-build': 15,
  'site-build': 15,
  'e2e-validation': 15,
  'seo-lighthouse': 15,
  'e2e-stack-validation': 15,
  'hostinger-deployment': 15,
  'global-certification': 10,
  'api-release': 10,
};

/** The `timeout-minutes` of each job, read at job level (four spaces), not a step's. */
function jobTimeoutViolations(
  workflow: string,
  expected: Readonly<Record<string, number>>
): string[] {
  const blocks = jobBlocks(workflow);
  return Object.entries(expected).flatMap(([job, minutes]) => {
    const line = (blocks.get(job) ?? []).find((l) =>
      /^ {4}timeout-minutes:/.test(l)
    );
    const found = line?.replace(/^ {4}timeout-minutes:/, '').trim();
    return found === String(minutes)
      ? []
      : [
          `the ${job} job must have timeout-minutes: ${minutes}, found: ${found ?? 'none'}`,
        ];
  });
}

const CURL_LIMITS = ['--connect-timeout 5', '--max-time 10'];

/**
 * FC 104 T1.2 · FC 107 F2 (T1.4): every wait for the released API, in the smoke and before the
 * rsync, reads the commit status `yekora/api-release` the App sets (scripts/lib/apiStatusPoll.ts:
 * the backoff, the 300 s budget, the exact context, state and creator), never `/health` from the
 * runner.
 */
const WAIT_FOR_API =
  'bun scripts/waitForApi.ts --github-status --repo ${{ github.repository }} --sha "$GITHUB_SHA" --max-seconds 300';

/** FC 107 F2 (T1.1): the only reader of catalog-data, followed by the file it writes. */
const FETCH_SNAPSHOT = 'bun scripts/fetchCatalogSnapshot.ts --out';

/** FC 104 T2.2: the smoke's probe hands curl's exit code over, and only that, for the marker. */
const PROBE_MARKER = 'bun scripts/waitForApi.ts --probe-exit "$code"';

/**
 * FC 107 F2: the step runs under `bash -e`; curl's exit code is caught with `|| code=$?`, or a
 * failed curl ends the step before the fallback to the CDN and the marker.
 */
const PROBE_EXIT = `"$@") || code=$?`;

/**
 * FC 104 F0 · FC 107 F2: the job of deploy.yml that reaches apiv1.yekora.mx, and the only one that
 * takes the origin road; the site build and the deploy read GitHub instead.
 */
const ORIGIN_JOBS = ['api-release'];

/**
 * FC 104 F0 · FC 108 T2.2: the jobs of deploy.yml that may leave a network marker: api-release on
 * the road to apiv1.yekora.mx, hostinger-deployment on its SSH connection to Hostinger.
 */
const MARKER_JOBS = ['api-release', 'hostinger-deployment'];

/**
 * FC 104 F0: the job uploads its network marker on failure only, named after its run attempt,
 * and a job that left no marker uploads nothing rather than failing the step.
 */
function markerUploadViolations(
  blocks: ReadonlyMap<string, string[]>
): string[] {
  return MARKER_JOBS.flatMap((job) => {
    const code = codeOf(blocks.get(job) ?? []).map((line) => line.trim());
    const name = code.indexOf(
      `name: apiv1-net-failure-${job}-attempt-\${{ github.run_attempt }}`
    );
    const step = code.slice(Math.max(0, name - 4), name + 4);
    const complete =
      name !== -1 &&
      [
        'if: failure()',
        'path: ${{ runner.temp }}/apiv1-failure.json',
        'if-no-files-found: ignore',
      ].every((line) => step.includes(line)) &&
      step.some((line) => line.startsWith('uses: actions/upload-artifact@'));
    return complete
      ? []
      : [
          `the ${job} job must upload its network marker on failure only (FC 104)`,
        ];
  });
}

/**
 * FC 026 Enmienda 9 (run 41248127975 hung 73 min): every curl is bounded; the API smoke and the
 * site wait for the released API through waitForApi.ts (FC 104 T1.2: 300 s with backoff, and its
 * diagnosis on timeout); the browser cache follows Playwright only. FC 104 F0: deploy.yml never
 * holds `actions: write`, and the job that reaches apiv1.yekora.mx uploads its marker.
 */
function boundedNetworkViolations(workflow: string): string[] {
  const violations: string[] = [];
  const code = codeOf(workflow.split(/\r?\n/));
  const unbounded = code.filter(
    (line) =>
      /\bcurl\b/.test(line) && !CURL_LIMITS.every((flag) => line.includes(flag))
  );
  if (unbounded.length > 0) {
    violations.push(
      `every curl needs ${CURL_LIMITS.join(' ')}: ${unbounded.length} without them`
    );
  }
  const blocks = jobBlocks(workflow);
  const release = codeOf(blocks.get('api-release') ?? []);
  for (const required of [WAIT_FOR_API, PROBE_EXIT, PROBE_MARKER]) {
    if (!release.some((line) => line.includes(required))) {
      violations.push(`the api-release smoke must run: ${required}`);
    }
  }
  if (code.some((line) => /^\s*actions:\s*write\b/.test(line))) {
    violations.push(
      'deploy.yml must never hold actions: write; only deploy-retry.yml may (FC 104)'
    );
  }
  violations.push(...markerUploadViolations(blocks));
  violations.push(...smokeProbeViolations(release));
  violations.push(...adminProbeViolations(release));
  violations.push(
    ...siteGateViolations(blocks.get('hostinger-deployment') ?? [])
  );
  violations.push(...browserCacheViolations(code, blocks));
  return violations;
}

/**
 * FC 084 T2.10, FC 085 T2.9, FC 087 F3, FC 088 F3 and FC 096: the keyset lists, and the health of the
 * campaigns' sending domain, that every release proves mounted and closed.
 */
const ADMIN_PROBES = [
  'inventory/movements',
  'inventory/summary',
  'orders',
  'catalog/products',
  'returns',
  'invoices/requests',
  // FC 085 T2.9: the offers and the coupons of the pricing console.
  'pricing/promotions',
  'pricing/coupons',
  // FC 087 F3: the customers and the tags of the CRM console.
  'crm/customers',
  'crm/tags',
  // FC 088 F3: the campaigns and the SPF/DKIM/DMARC diagnosis of their sending domain.
  'campaigns',
  'campaigns/deliverability',
  // FC 096: the retention preview of the owner, closed to anyone without the permission.
  'retention/preview',
  // FC 099 F0: the history of the payments mode of the operations console.
  'payments/mode/history',
  // FC 099 F1: the maintenance window of the operations console.
  'maintenance',
  // FC 102 F0: the mail panel, closed to anyone without mail:templates.
  'mail/templates',
] as const;

/**
 * FC 084 T2.10 (Enmienda 5): the release asks each of the lists without a session and demands
 * a 401 whose problem body says so. None of them may leave the loop, and neither the status nor
 * the body check may go.
 */
function adminProbeViolations(release: readonly string[]): string[] {
  const loop = release.find((line) => /^\s*for path in /.test(line)) ?? '';
  const asked = new Set(
    loop
      .replace(/^\s*for path in /, '')
      .replace(/;\s*do\s*$/, '')
      .split(/\s+/)
  );
  const violations = ADMIN_PROBES.filter((path) => !asked.has(path)).map(
    (path) => `the api-release smoke must ask without a session: ${path}`
  );
  for (const required of [
    'probe "admin $path (no session)" 401 /tmp/admin.json "https://apiv1.yekora.mx/v1/admin/$path"',
    "jq -e '.status == 401' /tmp/admin.json",
  ]) {
    if (!release.some((line) => line.includes(required))) {
      violations.push(`the api-release smoke must check: ${required}`);
    }
  }
  return violations;
}

/** The one curl of the smoke's `probe` helper: status to stdout, body to a file. */
const PROBE_CURL = `-o "$body" -w '%{http_code}' "$@"`;

/**
 * FC 043 T2.5: after the wait, every smoke check of the released API goes through `probe`, which
 * retries a 503 (a cold start) 5 times 3 s apart and prints the kept body with the failure. Only
 * the wait loop, its IPv4/IPv6 diagnosis and the probe itself may call curl in that job.
 */
function smokeProbeViolations(release: readonly string[]): string[] {
  const violations: string[] = [];
  for (const required of [
    'probe() {',
    'for attempt in 1 2 3 4 5; do',
    PROBE_CURL,
    '[ "$status" = "503" ] || break',
    'head -c 2000 "$body"',
  ]) {
    if (!release.some((line) => line.includes(required))) {
      violations.push(`the api-release smoke probe must have: ${required}`);
    }
  }
  const bare = release.filter(
    (line) => /\bcurl\b/.test(line) && !line.includes(PROBE_CURL)
  );
  if (bare.length > 0) {
    violations.push(
      `every api-release smoke check must go through probe: ${bare.length} bare curl`
    );
  }
  return violations;
}

/** The deploy builds after certification and syncs only once the API serves this commit. */
function siteGateViolations(block: readonly string[]): string[] {
  const violations: string[] = [];
  const needs = jobNeeds(block).join(', ');
  if (needs !== 'publish-mode, global-certification, site-build') {
    violations.push(
      `the hostinger-deployment job must wait for publish-mode, global-certification and site-build only, found: ${needs || 'nothing'}`
    );
  }
  const code = codeOf(block);
  const rsync = code.findIndex((line) => line.includes('rsync -avz'));
  const beforeSync = code.slice(0, rsync === -1 ? 0 : rsync);
  for (const required of [
    // FC 026 Enmienda 10: the site built at t = 0 by site-build.
    'actions/download-artifact@',
    'name: prod-static-out',
    // FC 107 F2 (T1.4): the same wait as the API smoke, then the job stops.
    WAIT_FOR_API,
    'exit 1',
    // Rebuilt from catalog-data only when this push changed apps/api; any doubt rebuilds.
    'BEFORE: ${{ github.event.before }}',
    '[ -n "$BEFORE" ]',
    '0000000000000000000000000000000000000000',
    'git cat-file -e "$BEFORE^{commit}"',
    'git diff --quiet "$BEFORE" "$GITHUB_SHA" -- apps/api; then',
    'else',
    'CATALOG_SNAPSHOT_FILE: ${{ runner.temp }}/catalog-snapshot.json',
    `${FETCH_SNAPSHOT} "$CATALOG_SNAPSHOT_FILE" && bun run build`,
  ]) {
    if (!beforeSync.some((line) => line.includes(required))) {
      violations.push(`the deploy must check before its rsync: ${required}`);
    }
  }
  return violations;
}

/**
 * The checks waitForApi.ts must keep (FC 039 · FC 104 T2.1): only a 200 with `status: 'ok'`,
 * `db: 'connected'` and this commit's sha ends the wait; each request is bounded; the waits come
 * from the T1.2 gate; the timeout prints DNS and IPv4/IPv6 reachability; and only a failure on
 * the network leaves the marker.
 *
 * @param source - Text of scripts/waitForApi.ts.
 * @returns Human-readable violations; empty when conformant.
 */
export function waitForApiViolations(source: string): string[] {
  return [
    'answer.status === 200 &&',
    "health?.status === 'ok' &&",
    "health.db === 'connected' &&",
    'health.sha === expectedSha',
    'signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)',
    'const REQUEST_TIMEOUT_MS = 10_000;',
    'decideHealthWait(',
    'nextWaitMs(round, elapsed, budget)',
    "runCommand('getent', ['ahosts', hostname])",
    '`-${family}`',
    "probe.kind === 'network' ? deps.mark(probe.reason) : null",
  ]
    .filter((required) => !source.includes(required))
    .map((required) => `scripts/waitForApi.ts must keep: ${required}`);
}

/** One cache key for every E2E lane, derived from Playwright's version, never bun.lock. */
function browserCacheViolations(
  code: readonly string[],
  blocks: ReadonlyMap<string, string[]>
): string[] {
  const violations: string[] = [];
  // The browser caches are the ones whose path is Playwright's; WebKit's apt cache has its own.
  const keys = code.filter(
    (line, i) =>
      /^\s+key:/.test(line) &&
      code[i - 1]?.trim() === 'path: ~/.cache/ms-playwright'
  );
  const expectedKey =
    "key: ${{ runner.os }}-playwright-${{ hashFiles('.playwright-version') }}";
  if (keys.length === 0 || keys.some((line) => line.trim() !== expectedKey)) {
    violations.push(`every browser cache must use ${expectedKey}`);
  }
  for (const job of ['e2e-validation', 'e2e-stack-validation']) {
    const lines = codeOf(blocks.get(job) ?? []);
    const writes = lines.some(
      (line) =>
        line.includes("devDependencies['@playwright/test']") &&
        line.includes('> .playwright-version')
    );
    if (!writes) {
      violations.push(
        `the ${job} job must write .playwright-version from package.json`
      );
    }
  }
  return violations;
}

function e2eMatrixViolations(workflow: string): string[] {
  const violations: string[] = [];
  const browsers = codeOf(jobBlocks(workflow).get('e2e-validation') ?? []);
  const missing = E2E_SHARDS.filter(
    (shard) => !browsers.some((line) => line.trim() === `- ${shard}`)
  );
  if (missing.length > 0) {
    violations.push(`the e2e-validation matrix lacks: ${missing.join(', ')}`);
  }
  if (
    codeOf(workflow.split(/\r?\n/)).some((line) => line.includes('wait-on'))
  ) {
    violations.push(
      'wait-on is back in deploy.yml (FC 026: curl probe instead)'
    );
  }
  return violations;
}

/**
 * FC 026 Enmienda 5: wait-on is gone from the dependencies; its two high advisories of
 * 2026-10-31 (follow-redirects, joi) came only through it.
 *
 * @param packageJson - Text of package.json.
 * @returns Human-readable violations; empty when conformant.
 */
export function dependencyViolations(packageJson: string): string[] {
  const { dependencies = {}, devDependencies = {} } = JSON.parse(
    packageJson
  ) as Record<string, Record<string, string> | undefined>;
  return 'wait-on' in { ...dependencies, ...devDependencies }
    ? ['wait-on is back in package.json (FC 026)']
    : [];
}

/** Whether a TypeScript line is a comment (`//`, `/*` or a ` * ` continuation). */
const isTsComment = (line: string) => /^\s*(?:\/\/|\/\*|\*)/.test(line);

/**
 * FC 039 (270_AN): no E2E suite waits for `networkidle`. It needs 500 ms with no request, which
 * WebKit sometimes never reports (run 41542562137); a suite waits for what the page shows.
 * Comment lines are skipped, so the reason can be written down where the wait was replaced.
 *
 * @param files - Path → text of every file under e2e/ and of the two Playwright configs.
 * @returns One message per file that still waits for an idle network.
 */
export function networkIdleViolations(
  files: ReadonlyMap<string, string>
): string[] {
  return [...files]
    .filter(([, text]) =>
      text
        .split(/\r?\n/)
        .some((line) => !isTsComment(line) && line.includes('networkidle'))
    )
    .map(([path]) => `${path} waits for networkidle (wait for page content)`);
}

/**
 * FC 043 T2.4: a heavy admin module reaches the browser only on demand. Its importer loads it
 * through `next/dynamic` with `ssr: false` and never imports it statically, so the module stays
 * out of the chunk every buyer downloads with the page (the catalog console of `/cuenta/`).
 *
 * @param importer - Repository path of the file that renders the module, for the message.
 * @param text - Text of that file.
 * @param module - Specifier the importer uses for the module, e.g. `./catalog/CatalogConsole`.
 * @returns Human-readable violations; empty when the module is a lazy, client-only chunk.
 */
export function lazyAdminChunkViolations(
  importer: string,
  text: string,
  module: string
): string[] {
  const code = text
    .split(/\r?\n/)
    .filter((line) => !isTsComment(line))
    .join('\n');
  const violations: string[] = [];
  if (new RegExp(`from '${module}'`).test(code)) {
    violations.push(`${importer} imports ${module} statically`);
  }
  if (!code.includes(`import('${module}')`)) {
    violations.push(
      `${importer} must load ${module} with dynamic(() => import(...))`
    );
  }
  if (!/\bdynamic\b[\s\S]*ssr: false/.test(code)) {
    violations.push(`${importer} must load ${module} with ssr: false`);
  }
  return violations;
}

/**
 * FC 026 T2: both Playwright configs block service workers, and only e2e/pwa.spec.ts lets them
 * run. In WebKit a service worker fetches the API past page.route, so any other suite that
 * allowed it could reach production.
 *
 * @param files - Path → text of every file under e2e/ and of the two Playwright configs.
 * @returns Human-readable violations; empty when conformant.
 */
export function serviceWorkerViolations(
  files: ReadonlyMap<string, string>
): string[] {
  const violations: string[] = [];
  for (const config of [
    'playwright.local.config.ts',
    'playwright.stack.config.ts',
  ]) {
    if (!files.get(config)?.includes("serviceWorkers: 'block'")) {
      violations.push(`${config} must block service workers`);
    }
  }
  for (const [path, text] of files) {
    const allows = codeOf(text.split(/\r?\n/)).some((line) =>
      line.includes("serviceWorkers: 'allow'")
    );
    if (allows && path !== 'e2e/pwa.spec.ts') {
      violations.push(`${path} must not allow service workers`);
    }
  }
  if (!files.get('e2e/pwa.spec.ts')?.includes("serviceWorkers: 'allow'")) {
    violations.push('e2e/pwa.spec.ts must allow the service worker it tests');
  }
  return violations;
}

function concurrencyViolations(workflow: string): string[] {
  const violations: string[] = [];
  const lines = workflow.split(/\r?\n/);
  const top = lines.indexOf('concurrency:');
  const cancel = top === -1 ? undefined : lines[top + 2];
  if (
    cancel !==
    "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}"
  ) {
    violations.push(
      'the workflow must cancel older runs of a pull request only (concurrency)'
    );
  }
  const blocks = jobBlocks(workflow);
  for (const job of ['api-release', 'hostinger-deployment']) {
    const block = blocks.get(job) ?? [];
    if (!block.includes('      cancel-in-progress: false')) {
      violations.push(`the ${job} job must never be cancelled`);
    }
  }
  return violations;
}

/**
 * Every R1 violation of the migrations workflow.
 *
 * @param workflow - Text of db-migrations.yml.
 * @param owner - GitHub login of the sovereign owner the actor must match.
 * @returns Human-readable violations; empty when conformant.
 */
export function migrationsWorkflowViolations(
  workflow: string,
  owner: string
): string[] {
  const violations: string[] = [];
  const triggers = workflowTriggers(workflow);
  if (triggers.join() !== 'workflow_dispatch') {
    violations.push(
      `triggers must be workflow_dispatch only, found: ${triggers.join(', ') || 'none'}`
    );
  }
  const lines = workflow.split(/\r?\n/).map((line) => line.trim());
  if (!lines.includes('environment: production-db')) {
    violations.push('the migrate job must run in environment production-db');
  }
  // Archon's convention (Ω, 2026-10-19): every run is titled with the migration it applies.
  if (
    !lines.includes(
      'run-name: 🏛️ ${{ inputs.migration_file }} · @${{ github.actor }}'
    )
  ) {
    violations.push(
      'the run title must name the migration file (Archon convention)'
    );
  }
  if (!workflow.includes(`[ "$ACTOR" = "${owner}" ]`)) {
    violations.push(`the actor guard for ${owner} is missing`);
  }
  violations.push(
    ...runnerViolations(workflow),
    ...parityViolations(lines, workflow),
    // FC 026 Enmienda 9: an authorization never waits long; a migration with its backup may.
    ...jobTimeoutViolations(workflow, { authorize: 5, migrate: 20 })
  );
  for (const uses of unpinnedActions(workflow)) {
    violations.push(`${uses} is not pinned by full commit SHA`);
  }
  return violations;
}

/** Runner each migrations job must use (FC 017 T2): only `migrate` reaches the database host. */
const MIGRATION_RUNNERS: Readonly<Record<string, string>> = {
  authorize: 'ubuntu-24.04',
  migrate: '[self-hosted, yekora-db]',
};

/**
 * The lines of every job, read from the two-space job keys under `jobs:`.
 *
 * @param workflow - Text of a workflow.
 * @returns Job id → the lines below its key, as written.
 */
function jobBlocks(workflow: string): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  let inJobs = false;
  let job: string[] | null = null;
  for (const line of workflow.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inJobs = line.trimEnd() === 'jobs:';
      job = null;
      continue;
    }
    if (!inJobs) continue;
    const key = /^ {2}([\w-]+):\s*$/.exec(line);
    if (key) {
      job = [];
      blocks.set(key[1], job);
      continue;
    }
    job?.push(line);
  }
  return blocks;
}

/**
 * The jobs a job waits for, whether `needs` is written on one line or spread over several (as
 * Prettier prints a long list).
 *
 * @param block - Lines of the job.
 * @returns Job ids in `needs`; empty when it has none.
 */
function jobNeeds(block: readonly string[]): string[] {
  const start = block.findIndex((line) => line.startsWith('    needs:'));
  if (start === -1) return [];
  const rest = block.slice(start + 1);
  const end = rest.findIndex((line) => !/^ {6,}\S/.test(line));
  const text = [block[start], ...rest.slice(0, end === -1 ? rest.length : end)]
    .join(' ')
    .replace(/^ {4}needs:/, '');
  return text
    .replace(/[[\]\s]/g, '')
    .split(',')
    .filter((job) => job !== '');
}

/**
 * The `runs-on` of every job.
 *
 * @param workflow - Text of a workflow.
 * @returns Job id → its `runs-on` value as written; a job without one is absent.
 */
function jobRunners(workflow: string): Map<string, string> {
  const runners = new Map<string, string>();
  for (const [job, lines] of jobBlocks(workflow)) {
    // Trimmed after matching: a lazy capture between `\s*` would backtrack (sonarjs).
    const runsOn = lines
      .map((line) => /^ {4}runs-on:(.*)$/.exec(line))
      .find((match) => match !== null);
    if (runsOn) runners.set(job, runsOn[1].trim());
  }
  return runners;
}

/**
 * FC 017 T2: `authorize` runs on GitHub's Ubuntu and `migrate` on the database host, written
 * exactly as in the file, so moving either job to another runner fails A08.
 */
function runnerViolations(workflow: string): string[] {
  const runners = jobRunners(workflow);
  return Object.entries(MIGRATION_RUNNERS)
    .filter(([job, expected]) => runners.get(job) !== expected)
    .map(
      ([job, expected]) =>
        `the ${job} job must run on ${expected}, found: ${runners.get(job) ?? 'none'}`
    );
}

/**
 * FC 015 (K-31, Archon's Rule 23): the migrations workflow publishes production's schema
 * fingerprint on every run, apply or skip, with the tested CLI, and decides its T1.2 verdict
 * with the tested pure gate.
 */
function parityViolations(
  lines: readonly string[],
  workflow: string
): string[] {
  const violations: string[] = [];
  if (!lines.includes('LINE=$(bun scripts/dbParityCheck.ts)')) {
    violations.push(
      'the schema fingerprint must come from scripts/dbParityCheck.ts'
    );
  }
  if (
    !lines.includes(
      "if: always() && steps.connect.outcome == 'success' && steps.plan.outcome == 'success' && steps.apply.outcome != 'failure'"
    )
  ) {
    violations.push('the schema fingerprint must run on apply and on skip');
  }
  if (
    !lines.includes(
      "if: steps.plan.outputs.decision == 'skip' || steps.backup.outcome == 'success'"
    )
  ) {
    violations.push(
      'an apply must wait for the backup, and a skip must still print its counters'
    );
  }
  if (!workflow.includes('| Huella de esquema PROD (Regla 23) |')) {
    violations.push('the summary must print the Rule 23 fingerprint line');
  }
  if (
    !workflow.includes(
      'import { workflowVerdict } from "./scripts/lib/dbParity.ts"'
    )
  ) {
    violations.push(
      'the T1.2 verdict must come from workflowVerdict (scripts/lib/dbParity.ts)'
    );
  }
  return violations;
}

/** Any use of the checkout action, whatever its version. */
const CHECKOUT = 'actions/checkout@';

/** FC 138 T1.1: the `gh` commands that read the repository from the folder they run in. */
const GH_REPO_COMMAND = /\bgh\s+(?:label|issue)\b/u;

/** FC 138 T1.1 F: a line that names the repository itself, by a flag or by the variable. */
const GH_REPO_INLINE =
  /(?:^|\s)(?:-R|--repo)[\s=]+["']?[^\s"']|\bGH_REPO=["']?[^\s"']/u;

/** What {@link ghRepoContextViolations} reads of a workflow, of a job and of a step. */
interface RepoScope {
  env?: Record<string, unknown> | null;
}

/** A step, as far as {@link ghRepoContextViolations} reads it. */
interface RepoStep extends RepoScope {
  name?: string;
  uses?: string;
  run?: string;
}

/** Whether this level declares GH_REPO with something in it. */
function declaresRepo(scope: RepoScope | null | undefined): boolean {
  const value = scope?.env?.GH_REPO;
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * The commands of a script that need a repository and do not name it. A command split with `\`
 * reads as one line, and what follows a `#` is a comment.
 */
function linesWithoutRepo(run: string): string[] {
  return run
    .replaceAll(/\\\r?\n/gu, ' ')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('#') && GH_REPO_COMMAND.test(line))
    .filter((line) => !GH_REPO_INLINE.test(line.replace(/\s#.*$/u, '')));
}

/**
 * FC 138 (A08 u, T1.1): every `gh label` and `gh issue` of a workflow knows its repository, from a
 * checkout earlier in its job, from a GH_REPO of the workflow, the job or the step, or from the line
 * itself. Without one `gh` fails with «not a git repository», the whole job turns red and what
 * the step had to say is never said.
 *
 * @param workflow - Text of the workflow.
 * @returns Human-readable violations; empty when conformant.
 */
export function ghRepoContextViolations(workflow: string): string[] {
  const invalid = yamlSyntaxViolations(workflow);
  if (invalid.length > 0) return invalid;
  const doc = parse(workflow) as
    | (RepoScope & {
        jobs?: Record<string, (RepoScope & { steps?: RepoStep[] }) | null>;
      })
    | null;
  const violations: string[] = [];
  for (const [name, job] of Object.entries(doc?.jobs ?? {})) {
    let known = declaresRepo(doc) || declaresRepo(job);
    for (const step of job?.steps ?? []) {
      if (step.uses?.startsWith(CHECKOUT)) known = true;
      if (known || declaresRepo(step)) continue;
      for (const line of linesWithoutRepo(step.run ?? '')) {
        violations.push(
          `the step «${step.name ?? '(unnamed)'}» of ${name} runs gh with no repository (GH_REPO, --repo or an earlier checkout): ${line}`
        );
      }
    }
  }
  return violations;
}

/** The pinned release of dependabot/fetch-metadata (v3.1.0) that FC 037 reviewed. */
const FETCH_METADATA =
  'dependabot/fetch-metadata@25dd0e34f4fe68f24cc83900b1fe3fe149efef98';

/**
 * Every violation of the Dependabot auto-merge workflow (FC 037, K-52, Ω's option a, A08): only
 * Dependabot's own PRs, only patches, only through GitHub auto-merge behind the Global
 * Certification check, enabled with SECURITY_AUTOFIX_TOKEN (so the merge deploys), and the
 * repository token never writes code. FC 138 (T1.2): it never checks out the code of the PR, so its
 * `gh` commands name the repository themselves.
 *
 * @param workflow - Text of dependabot-automerge.yml.
 * @returns Human-readable violations; empty when conformant.
 */
export function dependabotAutomergeViolations(workflow: string): string[] {
  const violations: string[] = [];
  const triggers = workflowTriggers(workflow);
  if (triggers.join() !== 'pull_request') {
    violations.push(
      `the only trigger must be pull_request, found: ${triggers.join(', ') || 'none'}`
    );
  }
  const required: readonly [string, string][] = [
    [
      "github.event.pull_request.user.login == 'dependabot[bot]' && github.actor == 'dependabot[bot]'",
      'it must act only on PRs opened and pushed by dependabot[bot]',
    ],
    [`uses: ${FETCH_METADATA}`, `it must use ${FETCH_METADATA}`],
    [
      "if: steps.metadata.outputs.update-type == 'version-update:semver-patch'",
      'auto-merge must be enabled for patches only',
    ],
    [
      'GH_TOKEN: ${{ secrets.SECURITY_AUTOFIX_TOKEN }}',
      'auto-merge must be enabled with SECURITY_AUTOFIX_TOKEN (the repository token does not deploy)',
    ],
    [
      '🔱 Yekora Global Certification',
      'auto-merge must be gated on the Global Certification check',
    ],
    [
      'gh pr merge --auto --squash',
      'a patch must merge through GitHub auto-merge',
    ],
    ['requires-omega-approval', 'a minor or major update must be held for Ω'],
  ];
  for (const [needle, message] of required) {
    if (!workflow.includes(needle)) violations.push(message);
  }
  if (/gh pr merge(?![^\n]*--auto)/.test(workflow)) {
    violations.push(
      'a PR may only be merged with --auto (behind the required check)'
    );
  }
  const lines = workflow.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes('contents: write')) {
    violations.push('the repository token must not get contents write');
  }
  const secrets = [...workflow.matchAll(/secrets\.\w+/g)].map((m) => m[0]);
  if (secrets.some((secret) => secret !== AUTOFIX_SECRET)) {
    violations.push(`only ${AUTOFIX_SECRET} may reach the auto-merge workflow`);
  }
  if (
    mentionsSelfHosted(workflow) ||
    lines.some((l) => l.startsWith('runs-on:') && l !== 'runs-on: ubuntu-24.04')
  ) {
    violations.push('every job must run on ubuntu-24.04');
  }
  for (const uses of unpinnedActions(workflow)) {
    violations.push(`${uses} is not pinned by full commit SHA`);
  }
  if (
    lines.some((line) => /^(?:- )?uses: *["']?actions\/checkout@/u.test(line))
  ) {
    violations.push('it must never check out the code of a Dependabot PR');
  }
  violations.push(...ghRepoContextViolations(workflow));
  violations.push(...jobTimeoutViolations(workflow, { automerge: 5 }));
  return violations;
}

/**
 * Every violation of the daily dependency audit (FC 016, K-32, A08). It runs the product's
 * audit gate on a public runner only, with pinned actions, on a schedule or by hand, and touches
 * the `security` Issue only when the gate fails.
 *
 * @param workflow - Text of dependency-audit-cron.yml.
 * @returns Human-readable violations; empty when conformant.
 */
export function auditCronViolations(workflow: string): string[] {
  const violations: string[] = [];
  const triggers = workflowTriggers(workflow).sort((a, b) =>
    a.localeCompare(b)
  );
  if (triggers.join() !== 'schedule,workflow_dispatch') {
    violations.push(
      `triggers must be schedule and workflow_dispatch, found: ${triggers.join(', ') || 'none'}`
    );
  }
  const runners = workflow
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('runs-on:'))
    .map((line) => line.slice('runs-on:'.length).trim());
  if (
    runners.length === 0 ||
    runners.some((runner) => runner !== 'ubuntu-24.04')
  ) {
    violations.push('every job must run on ubuntu-24.04');
  }
  if (mentionsSelfHosted(workflow)) {
    violations.push('it must never target a self-hosted runner');
  }
  for (const uses of unpinnedActions(workflow)) {
    violations.push(`${uses} is not pinned by full commit SHA`);
  }
  if (!workflow.includes('run: bun scripts/dependencyAuditGate.ts')) {
    violations.push('it must run scripts/dependencyAuditGate.ts');
  }
  // A whole line: `if: failure() && …` of the autofix job must not count as the issue step's.
  const lines = workflow.split(/\r?\n/).map((line) => line.trim());
  if (!lines.includes('if: failure()')) {
    violations.push(
      'the security Issue must be opened only when the audit fails'
    );
  }
  violations.push(...autoFixViolations(workflow));
  violations.push(...tokenWatchViolations(workflow));
  violations.push(
    ...jobTimeoutViolations(workflow, {
      audit: 15,
      autofix: 15,
      'token-expiration-check': 5,
    })
  );
  return violations;
}

/**
 * Every violation of the hourly catalog freshness check (FC 091 T1.3, A08). It runs the check on
 * a public runner only, every hour at :45 and by hand, from main, with pinned actions, and gives
 * the run only the permission to dispatch deploy.yml (Actions: write, no other write).
 *
 * @param workflow - Text of catalog-freshness.yml.
 * @returns Human-readable violations; empty when conformant.
 */
export function catalogFreshnessViolations(workflow: string): string[] {
  const violations: string[] = [];
  const triggers = workflowTriggers(workflow).sort((a, b) =>
    a.localeCompare(b)
  );
  if (triggers.join() !== 'schedule,workflow_dispatch') {
    violations.push(
      `triggers must be schedule and workflow_dispatch, found: ${triggers.join(', ') || 'none'}`
    );
  }
  const lines = workflow.split(/\r?\n/).map((line) => line.trim());
  if (!lines.includes("- cron: '45 * * * *'")) {
    violations.push("it must run every hour at :45 (cron '45 * * * *')");
  }
  const runners = lines
    .filter((line) => line.startsWith('runs-on:'))
    .map((line) => line.slice('runs-on:'.length).trim());
  if (
    runners.length === 0 ||
    runners.some((runner) => runner !== 'ubuntu-24.04')
  ) {
    violations.push('every job must run on ubuntu-24.04');
  }
  if (mentionsSelfHosted(workflow)) {
    violations.push('it must never target a self-hosted runner');
  }
  for (const uses of unpinnedActions(workflow)) {
    violations.push(`${uses} is not pinned by full commit SHA`);
  }
  if (!lines.includes('run: bun scripts/checkCatalogFreshness.ts')) {
    violations.push('it must run scripts/checkCatalogFreshness.ts');
  }
  if (!lines.includes("if: github.ref == 'refs/heads/main'")) {
    violations.push('it must run only from main');
  }
  if (!lines.includes('actions: write') || !lines.includes('contents: read')) {
    violations.push('it needs exactly contents: read and actions: write');
  }
  if (
    lines.some((line) => /^(?:contents|pull-requests|issues): write/.test(line))
  ) {
    violations.push(
      'it must not write to the repository, issues or pull requests'
    );
  }
  violations.push(...jobTimeoutViolations(workflow, { freshness: 10 }));
  return violations;
}

/** FC 104 F1: the condition of the retry job, verbatim; FC 119 raised its cap to the 6th attempt. */
const RETRY_IF =
  "if: github.event.workflow_run.conclusion == 'failure' && github.event.workflow_run.head_branch == 'main' && (github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'workflow_dispatch') && github.event.workflow_run.run_attempt <= 5";

/**
 * FC 104 F1 (A08 p): deploy-retry.yml is triggered only by a completed run of the deploy, runs on
 * ubuntu-24.04 with pinned actions, holds exactly actions: write and contents: read, filters on
 * main, push or dispatch and `run_attempt <= 5` (FC 119), and runs decideDeployRetry.ts within 12 minutes
 * (FC 118 T2.3: its longest wait is 5). The job names the gate re-runs must be, letter for letter, `name:` lines of deploy.yml.
 *
 * @param workflow - Text of deploy-retry.yml.
 * @param deploy - Text of deploy.yml.
 * @param retryableJobs - The names the gate re-runs (RETRYABLE_JOBS of deployRetryGate.ts).
 * @returns Human-readable violations; empty when conformant.
 */
export function deployRetryWorkflowViolations(
  workflow: string,
  deploy: string,
  retryableJobs: readonly string[]
): string[] {
  const violations: string[] = [];
  const triggers = workflowTriggers(workflow);
  if (triggers.join() !== 'workflow_run') {
    violations.push(
      `the only trigger must be workflow_run, found: ${triggers.join(', ') || 'none'}`
    );
  }
  const lines = codeOf(workflow.split(/\r?\n/)).map((line) => line.trim());
  for (const required of [
    "workflows: ['🚀 Yekora Deployment']",
    'types: [completed]',
    RETRY_IF,
    'run: bun scripts/decideDeployRetry.ts',
    'actions: write',
    'contents: read',
  ]) {
    if (!lines.includes(required)) {
      violations.push(`deploy-retry.yml must have: ${required}`);
    }
  }
  if (
    lines.some((line) =>
      /^(?:contents|pull-requests|issues|packages|id-token): write/.test(line)
    )
  ) {
    violations.push(
      'deploy-retry.yml must hold actions: write and contents: read only'
    );
  }
  const runners = lines
    .filter((line) => line.startsWith('runs-on:'))
    .map((line) => line.slice('runs-on:'.length).trim());
  if (
    runners.length === 0 ||
    runners.some((runner) => runner !== 'ubuntu-24.04')
  ) {
    violations.push('every job of deploy-retry.yml must run on ubuntu-24.04');
  }
  if (mentionsSelfHosted(workflow)) {
    violations.push('deploy-retry.yml must never target a self-hosted runner');
  }
  for (const uses of unpinnedActions(workflow)) {
    violations.push(`${uses} is not pinned by full commit SHA`);
  }
  violations.push(...jobTimeoutViolations(workflow, { decide: 12 }));
  const names = new Set(
    deploy
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('name: '))
      .map((line) => line.slice('name: '.length))
  );
  for (const name of retryableJobs) {
    if (!names.has(name)) {
      violations.push(`the retried job «${name}» is not a name: of deploy.yml`);
    }
  }
  return violations;
}

/**
 * FC 104 T2.5: one file never writes an address into `--resolve`, and never skips the TLS check:
 * a workflow's curl command, or a quoted argument of a script (comments may name the flags).
 */
function originFileViolations(path: string, text: string): string[] {
  const violations: string[] = [];
  if (/apiv1\.yekora\.mx:443:\d/.test(text)) {
    violations.push(
      `${path} writes an address into --resolve; it must come from APIV1_ORIGIN_IP`
    );
  }
  const skips = path.endsWith('.yml')
    ? codeOf(text.split(/\r?\n/)).some((line) =>
        /\bcurl\b.*\s(?:-k|--insecure)(?:\s|$)/.test(line)
      )
    : /['"](?:-k|--insecure)['"]/.test(text);
  if (skips) violations.push(`${path} skips the TLS check (-k or --insecure)`);
  return violations;
}

/**
 * FC 104 T2.5 (A08 · A09): the origin's address comes only from the APIV1_ORIGIN_IP secret,
 * through `env:`, and only in api-release (FC 107 F2), the job that reaches apiv1.yekora.mx; no file writes an address
 * into `--resolve`, and no curl skips the certificate (`-k`, `--insecure`): a workflow's curl
 * command, or a quoted argument of a script. Tests stay out of `files`.
 *
 * @param deploy - Text of deploy.yml.
 * @param files - Path and text of every workflow and of the code under scripts/ and lib/.
 * @returns Human-readable violations; empty when conformant.
 */
export function originSecretViolations(
  deploy: string,
  files: ReadonlyMap<string, string>
): string[] {
  const violations: string[] = [];
  const secretLine = 'APIV1_ORIGIN_IP: ${{ secrets.APIV1_ORIGIN_IP }}';
  for (const [job, block] of jobBlocks(deploy)) {
    const uses = codeOf(block).filter((line) =>
      line.includes('secrets.APIV1_ORIGIN_IP')
    );
    if (uses.length > 0 && !ORIGIN_JOBS.includes(job)) {
      violations.push(`the ${job} job must not receive APIV1_ORIGIN_IP`);
    }
    if (uses.some((line) => line.trim() !== secretLine)) {
      violations.push(
        `the ${job} job must pass APIV1_ORIGIN_IP only as ${secretLine}`
      );
    }
  }
  for (const job of ORIGIN_JOBS) {
    const block = codeOf(jobBlocks(deploy).get(job) ?? []);
    if (!block.some((line) => line.trim() === secretLine)) {
      violations.push(
        `the ${job} job must take the origin road (${secretLine})`
      );
    }
  }
  for (const [path, text] of files) {
    violations.push(...originFileViolations(path, text));
  }
  return violations;
}

/**
 * FC 038 T2.0: the expiry watch of SECURITY_AUTOFIX_TOKEN is a job of its own that runs on every
 * daily run (`if: always()`, no `needs`), so an audit at zero cannot skip it.
 */
function tokenWatchViolations(workflow: string): string[] {
  const block = jobBlocks(workflow).get('token-expiration-check');
  if (block === undefined)
    return ['the token-expiration-check job is missing (FC 038)'];
  const lines = block.map((line) => line.trim());
  const violations: string[] = [];
  if (!lines.includes('run: bun scripts/checkTokenExpiration.ts'))
    violations.push(
      'token-expiration-check must run scripts/checkTokenExpiration.ts'
    );
  if (!lines.includes('if: always()'))
    violations.push(
      'token-expiration-check must run on every daily run (if: always())'
    );
  if (jobNeeds(block).length > 0)
    violations.push('token-expiration-check must not wait for another job');
  if (!lines.includes('TOKEN_TO_CHECK: ${{ secrets.SECURITY_AUTOFIX_TOKEN }}'))
    violations.push(
      'token-expiration-check must inspect SECURITY_AUTOFIX_TOKEN itself'
    );
  return violations;
}

/** The only secret the audit workflow may read (FC 036: pushes the fix PR, nothing else). */
const AUTOFIX_SECRET = 'secrets.SECURITY_AUTOFIX_TOKEN';

/**
 * FC 036 T2.2 (Ω's option a): the issue closes only on a clean audit; the auto-fix applies
 * patches only, through a PR whose auto-merge is gated on the Global Certification check; the
 * repository token never writes code, and no other secret reaches the workflow.
 */
function autoFixViolations(workflow: string): string[] {
  const violations: string[] = [];
  const required: readonly [string, string][] = [
    [
      'if: success()',
      'the issue must close only when the audit is back to zero',
    ],
    ['gh issue close', 'a clean audit must close the security issue'],
    [
      'run: bun scripts/securityAutoFix.ts',
      'the autofix job must run scripts/securityAutoFix.ts',
    ],
    [
      "if: failure() && needs.audit.result == 'failure'",
      'the autofix job must run only after a failed audit',
    ],
    [
      '🔱 Yekora Global Certification',
      'auto-merge must be gated on the Global Certification check',
    ],
    [
      '--auto --squash',
      'patch PRs must merge through GitHub auto-merge, never directly',
    ],
  ];
  for (const [needle, message] of required) {
    if (!workflow.includes(needle)) violations.push(message);
  }
  // In the autofix job itself: the token watch (FC 038) has the same line and must not count.
  const autofix = (jobBlocks(workflow).get('autofix') ?? []).map((l) =>
    l.trim()
  );
  if (!autofix.includes('persist-credentials: false')) {
    violations.push('the autofix checkout must not keep the repository token');
  }
  const writes = workflow
    .split(/\r?\n/)
    .map((line) => line.trim())
    .some((line) => ['contents: write', 'pull-requests: write'].includes(line));
  if (writes) {
    violations.push(
      'the repository token must not get contents or pull-requests write'
    );
  }
  const secrets = [...workflow.matchAll(/secrets\.\w+/g)].map((m) => m[0]);
  if (secrets.some((secret) => secret !== AUTOFIX_SECRET)) {
    violations.push(`only ${AUTOFIX_SECRET} may reach the audit workflow`);
  }
  if (/gh pr merge(?![^\n]*--auto)/.test(workflow)) {
    violations.push(
      'a PR may only be merged with --auto (behind the required check)'
    );
  }
  return violations;
}

/**
 * Every violation of the Dependabot policy (FC 016, Archon's model): the `bun` ecosystem, no
 * major jumps for any dependency, and the two groups.
 *
 * @param config - Text of .github/dependabot.yml.
 * @returns Human-readable violations; empty when conformant.
 */
export function dependabotViolations(config: string): string[] {
  const violations: string[] = [];
  const lines = config.split(/\r?\n/).map((line) => line.trim());
  if (!lines.includes('- package-ecosystem: bun')) {
    violations.push('the ecosystem must be bun (it updates bun.lock)');
  }
  const ignoresMajors =
    lines.includes("- dependency-name: '*'") &&
    lines.includes('- version-update:semver-major');
  if (!ignoresMajors) {
    violations.push('major updates must be ignored for every dependency');
  }
  for (const group of ['dev-dependencies:', 'production-patches:']) {
    if (!lines.includes(group)) {
      violations.push(`the group ${group.slice(0, -1)} is missing`);
    }
  }
  return violations;
}

/** Lines sandbox-purge.yml must hold, trimmed, and what is wrong without each one. */
const PURGE_LINES: readonly (readonly [string, string])[] = [
  [
    'environment: production-db',
    'the purge job must run in environment production-db',
  ],
  ['group: db-migrations-prod', 'it must share the group of the migrations'],
  ['cancel-in-progress: false', 'a running purge must never be cancelled'],
  [
    'bun scripts/backupCrypto.ts decrypt --in "$FILE" --verify \\',
    'the backup must be verified',
  ],
  [
    "if: inputs.action == 'execute' && steps.upload.outcome == 'success'",
    'the purge must wait for the uploaded backup',
  ],
  [
    "EXPECT='purge refused (NOTHING_TO_PURGE)'",
    'the check after the purge must expect NOTHING_TO_PURGE',
  ],
  [
    'EXPECT="purge refused (UNKNOWN_ORDER), nothing deleted (${N} offending order(s))"',
    'the check after the purge must count every listed order as gone',
  ],
];

/**
 * Every violation of the cleanup button (FC 098 T2.3): dispatched by hand by the owner, on the
 * database runner only after authorization, never next to a migration, deleting only after a
 * verified backup, only the approved batch, and never printing an order number.
 *
 * @param workflow - Text of sandbox-purge.yml.
 * @param owner - GitHub login of the sovereign owner the actor must match.
 * @returns Human-readable violations; empty when conformant.
 */
export function sandboxPurgeWorkflowViolations(
  workflow: string,
  owner: string
): string[] {
  const violations: string[] = [];
  const triggers = workflowTriggers(workflow);
  if (triggers.join() !== 'workflow_dispatch') {
    violations.push(
      `triggers must be workflow_dispatch only, found: ${triggers.join(', ') || 'none'}`
    );
  }
  if (!workflow.includes(`[ "$ACTOR" = "${owner}" ]`)) {
    violations.push(`the actor guard for ${owner} is missing`);
  }
  const lines = workflow.split(/\r?\n/).map((line) => line.trim());
  violations.push(
    ...PURGE_LINES.filter(([line]) => !lines.includes(line)).map(
      ([, problem]) => problem
    )
  );
  const runs = lines.filter((line) =>
    line.includes('bun scripts/purgeSandboxOrders.ts')
  );
  if (runs.some((line) => !line.includes('--redact-order-numbers'))) {
    violations.push('every purge call must redact order numbers');
  }
  const deletes = runs.filter((line) => line.includes('--execute'));
  if (
    deletes.length !== 1 ||
    !deletes[0].includes('--expect-fingerprint "$EXPECTED_FINGERPRINT"')
  ) {
    violations.push('exactly one call may delete, and only the approved batch');
  }
  if (
    workflow.indexOf('decrypt --in "$FILE" --verify') >
    workflow.indexOf('--execute --expect-fingerprint')
  ) {
    violations.push('the backup must be verified before the purge');
  }
  const runners = jobRunners(workflow);
  for (const [job, expected] of Object.entries(PURGE_RUNNERS)) {
    if (runners.get(job) !== expected) {
      violations.push(
        `the ${job} job must run on ${expected}, found: ${runners.get(job) ?? 'none'}`
      );
    }
  }
  if (!jobNeeds(jobBlocks(workflow).get('purge') ?? []).includes('authorize')) {
    violations.push('the purge job must wait for authorize');
  }
  violations.push(
    ...jobTimeoutViolations(workflow, { authorize: 5, purge: 20 }),
    ...unpinnedActions(workflow).map(
      (uses) => `${uses} is not pinned by full commit SHA`
    )
  );
  return violations;
}

/** Runner each job of the cleanup button must use. */
const PURGE_RUNNERS: Readonly<Record<string, string>> = {
  authorize: 'ubuntu-24.04',
  purge: '[self-hosted, yekora-db]',
};

/** GitHub's published ed25519 host key (api.github.com/meta), the only one the push trusts. */
const GITHUB_HOST_KEY =
  'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';

/** How the deploy key reaches the one step that pushes api-release. */
const DEPLOY_KEY_LINE =
  'API_RELEASE_DEPLOY_KEY: ${{ secrets.API_RELEASE_DEPLOY_KEY }}';

/** What the api-release job must hold so the key only ever talks to github.com (FC 107). */
const DEPLOY_KEY_SAFEGUARDS = [
  'install -m 600 /dev/null "$HOME/.ssh/yekora_api_release"',
  `echo '${GITHUB_HOST_KEY}' > "$HOME/.ssh/yekora_known_hosts"`,
  '-o IdentitiesOnly=yes',
  '-o BatchMode=yes',
  '-o StrictHostKeyChecking=yes',
  '-o UserKnownHostsFile=$HOME/.ssh/yekora_known_hosts',
  "git -C release push 'git@github.com:${{ github.repository }}.git' HEAD:refs/heads/api-release",
];

/**
 * The lines of one step of a job, from its `- name:` to the next step; empty when it is absent.
 *
 * @param block - Trimmed code lines of the job.
 * @param name - The step's `- name:` line.
 */
function stepOf(block: readonly string[], name: string): string[] {
  const start = block.indexOf(name);
  if (start === -1) return [];
  const end = block.findIndex(
    (line, index) => index > start && line.startsWith('- name:')
  );
  return block.slice(start, end === -1 ? undefined : end);
}

/** Whether some line of a workflow's code names the deploy key. */
function namesDeployKey(lines: readonly string[]): boolean {
  return codeOf(lines).some((line) => line.includes('API_RELEASE_DEPLOY_KEY'));
}

/**
 * How the api-release job handles the key: passed once to its publish step, with every
 * safeguard, and removed afterwards by a step that always runs.
 */
function deployKeyStepViolations(block: readonly string[]): string[] {
  const violations: string[] = [];
  const release = codeOf(block).map((line) => line.trim());
  const publishName = '- name: Publish to the api-release branch';
  const cleanupName = '- name: Remove the deploy key';
  const publish = stepOf(release, publishName);
  const uses = release.filter((line) =>
    line.includes('secrets.API_RELEASE_DEPLOY_KEY')
  );
  if (!publish.includes(DEPLOY_KEY_LINE) || uses.length !== 1) {
    violations.push(
      `api-release must pass the deploy key once, to its publish step, as ${DEPLOY_KEY_LINE}`
    );
  }
  for (const required of DEPLOY_KEY_SAFEGUARDS) {
    if (!publish.some((line) => line.includes(required))) {
      violations.push(`the api-release publish must have: ${required}`);
    }
  }
  const cleanup = stepOf(release, cleanupName);
  const removes = cleanup.some((line) =>
    line.startsWith('run: rm -f "$HOME/.ssh/yekora_api_release"')
  );
  if (
    release.indexOf(cleanupName) < release.indexOf(publishName) ||
    !cleanup.includes('if: always()') ||
    !removes
  ) {
    violations.push(
      'api-release must remove the deploy key after the publish in a step that always runs'
    );
  }
  return violations;
}

/**
 * FC 107 F1 (A08 q, first part): deploy.yml never holds `contents: write`; the api-release branch
 * is pushed with API_RELEASE_DEPLOY_KEY, which reaches only the publish step of api-release
 * through `env:`, is written with mode 600, talks only to github.com with its host key pinned
 * (never `StrictHostKeyChecking=no` or `accept-new`) and is removed by a step that always runs.
 * No other job and no other workflow names the key.
 *
 * @param deploy - Text of deploy.yml.
 * @param workflows - Path and text of every other workflow.
 * @returns Human-readable violations; empty when conformant.
 */
export function apiReleaseDeployKeyViolations(
  deploy: string,
  workflows: ReadonlyMap<string, string>
): string[] {
  const violations: string[] = [];
  const code = codeOf(deploy.split(/\r?\n/));
  if (code.some((line) => line.trim() === 'contents: write')) {
    violations.push('deploy.yml must not hold contents: write');
  }
  if (
    code.some((line) => /StrictHostKeyChecking=(?:no|accept-new)/.test(line))
  ) {
    violations.push('deploy.yml must never skip the SSH host key check');
  }
  const blocks = jobBlocks(deploy);
  for (const [job, block] of blocks) {
    if (job !== 'api-release' && namesDeployKey(block)) {
      violations.push(`the ${job} job must not receive API_RELEASE_DEPLOY_KEY`);
    }
  }
  violations.push(...deployKeyStepViolations(blocks.get('api-release') ?? []));
  for (const [path, text] of workflows) {
    if (namesDeployKey(text.split(/\r?\n/))) {
      violations.push(`${path} must not name API_RELEASE_DEPLOY_KEY`);
    }
  }
  return violations;
}

/** FC 107 F2: the jobs that read catalog-data instead of apiv1.yekora.mx. */
const CATALOG_DATA_JOBS = ['site-build', 'hostinger-deployment'];

/** FC 107 T0.2: the required check only the CI sets; the API never writes it. */
const GLOBAL_CERTIFICATION = 'Yekora Global Certification';

/**
 * FC 107 F2 (A08 q, second part): catalog-data is data the CI reads only through
 * scripts/fetchCatalogSnapshot.ts, which proves its provenance (T1.1 P) and reads at the proven
 * commit. So (1) no workflow triggers on it, checks it out or reads it with git (outside the name
 * of a job or a step, no workflow code names the branch); (2) the site build and the deploy read it with that
 * script and (3) never reach apiv1.yekora.mx nor receive APIV1_ORIGIN_IP; (4) no source of the
 * API names the required check «🔱 Yekora Global Certification», so the App can only ever set
 * `yekora/api-release`; and (5) api-release keeps its external smoke of apiv1.yekora.mx (C3)
 * with the origin road.
 *
 * @param deploy - Text of deploy.yml.
 * @param workflows - Path and text of every other workflow.
 * @param apiSources - Path and text of every source of apps/api/src (tests excluded).
 * @returns Human-readable violations; empty when conformant.
 */
export function catalogDataIsolationViolations(
  deploy: string,
  workflows: ReadonlyMap<string, string>,
  apiSources: ReadonlyMap<string, string>
): string[] {
  const violations: string[] = [];
  for (const [path, text] of [
    ['.github/workflows/deploy.yml', deploy] as const,
    ...workflows,
  ]) {
    const raw = codeOf(text.split(/\r?\n/))
      .map((line) => line.trim())
      .filter(
        (line) => line.includes('catalog-data') && !/^(?:- )?name:/.test(line)
      );
    if (raw.length > 0) {
      violations.push(
        `${path} must read catalog-data only through scripts/fetchCatalogSnapshot.ts (no trigger, checkout or git read)`
      );
    }
  }
  const blocks = jobBlocks(deploy);
  for (const job of CATALOG_DATA_JOBS) {
    const code = codeOf(blocks.get(job) ?? []);
    if (!code.some((line) => line.includes(FETCH_SNAPSHOT))) {
      violations.push(
        `the ${job} job must read the catalog with scripts/fetchCatalogSnapshot.ts`
      );
    }
    if (
      code.some(
        (line) =>
          line.includes('apiv1.yekora.mx') || line.includes('APIV1_ORIGIN_IP')
      )
    ) {
      violations.push(`the ${job} job must not reach apiv1.yekora.mx (FC 107)`);
    }
  }
  for (const [path, text] of apiSources) {
    if (text.includes(GLOBAL_CERTIFICATION)) {
      violations.push(
        `${path} must never name the ${GLOBAL_CERTIFICATION} check`
      );
    }
  }
  const release = codeOf(blocks.get('api-release') ?? []);
  for (const required of [
    'probe health 200 /tmp/health.json https://apiv1.yekora.mx/health',
    'APIV1_ORIGIN_IP: ${{ secrets.APIV1_ORIGIN_IP }}',
  ]) {
    if (!release.some((line) => line.includes(required))) {
      violations.push(
        `api-release must keep its external smoke (C3): ${required}`
      );
    }
  }
  return violations;
}

/** FC 108 (a): the options that put every SSH call of the deploy on one master connection. */
const SSH_MASTER_OPTIONS = [
  'ControlMaster=auto',
  'ControlPath=$HOME/.ssh/yekora_ctrl',
  'ControlPersist=120',
  'ServerAliveInterval=15',
  'ServerAliveCountMax=4',
  'StrictHostKeyChecking=yes',
];

/**
 * FC 108 (b): the master is opened with its exit code caught, then checked inside a condition, and
 * retried only on T1.1 N: the same refusal and network alternations as classifySshConnectError.
 */
const SSH_CONNECT_LINES = [
  'for attempt in 1 2 3; do',
  `|| grep -qiE '${SSH_REFUSAL_PATTERN}' "$err" \\`,
  `|| ! grep -qiE '${SSH_NETWORK_PATTERN}' "$err"; then`,
  'ssh -M -N -f $SSH_OPTS "$SSH_USERNAME@$SSH_HOST" 2>"$err" || code=$?',
  'if [ "$code" -eq 0 ] && ssh -S "$SSH_CTRL" -O check "$SSH_USERNAME@$SSH_HOST" > /dev/null 2>&1; then',
  'bun scripts/waitForApi.ts --ssh-exit "$code" --ssh-stderr-file "$err"',
];

/** FC 108 (c): every A1 check runs over the live master, its exit code caught, failing closed. */
const A1_CLOSED_LINES = [
  'master_alive() { ssh -S "$SSH_CTRL" -O check "$SSH_USERNAME@$SSH_HOST" > /dev/null 2>&1; }',
  'bun scripts/waitForApi.ts --ssh-exit "$1" --ssh-stderr-file "$err"',
  `$SSH_CMD "$SSH_USERNAME@$SSH_HOST" 'ls ~' > /dev/null 2>"$err" || code=$?`,
  'if [ "$code" -eq 255 ] || ! master_alive; then network_drop "$code" "ls ~"; fi',
  'rsync --list-only -e "$SSH_CMD" "$SSH_USERNAME@$SSH_HOST:./" > /dev/null 2>"$err" || code=$?',
  'LISTING=$(rsync --list-only -e "$SSH_CMD" "$SSH_USERNAME@$SSH_HOST:$outside" 2>"$err") || code=$?',
];

/** FC 108 (d): the master is closed and the key, the socket and the stderr removed, always. */
const SSH_CLEANUP_LINES = [
  'ssh -S "$HOME/.ssh/yekora_ctrl" -O exit "$SSH_USERNAME@$SSH_HOST" 2>/dev/null || true',
  'rm -f ~/.ssh/yekora_deploy ~/.ssh/yekora_ctrl "$RUNNER_TEMP/ssh-connect.err"',
];

/** The steps of the deploy that hold the SSH road, by their `- name:` lines. */
const SSH_STEPS = {
  connect:
    '- name: 🔌 Open one SSH connection to Hostinger (≤ 3 attempts, FC 108 T1.1)',
  probe: '- name: 🛡️ A1 probe — the key only reaches yekora.mx/public_html',
  rsync: '- name: 🚀 Deploy out/ to public_html via rsync',
  cleanup:
    '- name: Close the SSH connection and remove the key from the runner',
};

/** The lines of `required` that no line of `step` contains, as violations of `what`. */
function missingLines(
  step: readonly string[],
  required: readonly string[],
  what: string
): string[] {
  return required
    .filter((line) => !step.some((code) => code.includes(line)))
    .map((line) => `${what} must have: ${line}`);
}

/**
 * FC 108 (A08 r): the deploy reaches Hostinger over one SSH master connection (a), opened at most
 * three times with every exit code caught under `bash -e` and the marker left only for a network
 * failure before the rsync (b); the A1 probe runs over that live master, catches every exit code,
 * tells a refused `ls ~` from a dropped one and never swallows a failed escape listing with
 * `|| true` (c); and a step that always runs closes the master and removes the key (d). The
 * connection comes before the probe, the probe before the rsync. Rule q) of FC 107 stays apart.
 *
 * @param deploy - Text of deploy.yml.
 * @returns Human-readable violations; empty when conformant.
 */
export function hostingerSshResilienceViolations(deploy: string): string[] {
  const block = codeOf(jobBlocks(deploy).get('hostinger-deployment') ?? []).map(
    (line) => line.trim()
  );
  const violations = SSH_MASTER_OPTIONS.filter(
    (option) => !block.some((line) => line.includes(option))
  ).map((option) => `hostinger-deployment must open SSH with ${option}`);
  const connect = stepOf(block, SSH_STEPS.connect);
  const probe = stepOf(block, SSH_STEPS.probe);
  const cleanup = stepOf(block, SSH_STEPS.cleanup);
  violations.push(
    ...missingLines(connect, SSH_CONNECT_LINES, 'the SSH connection step'),
    ...missingLines(probe, A1_CLOSED_LINES, 'the A1 probe'),
    ...missingLines(cleanup, SSH_CLEANUP_LINES, 'the SSH cleanup')
  );
  const bare = connect.filter(
    (line) =>
      (/^ssh -M\b/.test(line) && !line.endsWith('|| code=$?')) ||
      /^ssh -S .* -O check/.test(line)
  );
  if (bare.length > 0) {
    violations.push(
      'the SSH connection step must never run ssh -M or -O check bare under bash -e'
    );
  }
  if (probe.some((line) => line.includes('|| true'))) {
    violations.push(
      'the A1 probe must never swallow a failed check with || true'
    );
  }
  if (!cleanup.includes('if: always()')) {
    violations.push('the SSH cleanup must run always (if: always())');
  }
  const order = [SSH_STEPS.connect, SSH_STEPS.probe, SSH_STEPS.rsync].map(
    (name) => block.indexOf(name)
  );
  if (order.includes(-1) || order[0] > order[1] || order[1] > order[2]) {
    violations.push(
      'hostinger-deployment must open the SSH connection, then run the A1 probe, then the rsync'
    );
  }
  return violations;
}

/** A job of a parsed workflow, as far as rule s) reads it. */
interface ParsedJob {
  needs?: string | string[];
  if?: unknown;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  'continue-on-error'?: unknown;
  steps?: {
    id?: string;
    name?: string;
    if?: unknown;
    run?: string;
    'continue-on-error'?: unknown;
  }[];
}

/** FC 116: the jobs that test code, skipped only when publish-mode says this commit passed them. */
const FULL_RUN_JOBS = [
  'static-analysis',
  'dependency-audit',
  'frontend-validation',
  'tooling-validation',
  'backend-validation',
  'database-validation',
  'security-scan',
  'e2e-build',
  'e2e-stack-validation',
  'sonar-scan',
];

/** FC 116: the run may be judged for the fast lane only from a dispatch on main that asks for it. */
const CATALOG_DISPATCH_IF =
  "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.catalog_only == true && inputs.maintenance_window != true";

const FULL_RUN_IF = "needs.publish-mode.outputs.fast_track != 'true'";
const RELEASING_IF =
  "(github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main'";

/**
 * FC 116 T2.1: the exact condition of every job after the certification. The last two name
 * `!cancelled()`: GitHub adds `success()` to a condition without a status function, and a skipped
 * certification would then skip the deploy in silence. `always()` would publish a cancelled run.
 */
const FAST_LANE_IFS: Readonly<Record<string, string>> = {
  'global-certification': `always() && ${FULL_RUN_IF}`,
  'api-release': `${RELEASING_IF} && ${FULL_RUN_IF} && needs.global-certification.result == 'success'`,
  'hostinger-deployment': `\${{ !cancelled() && ${RELEASING_IF} && needs.publish-mode.result == 'success' && needs.site-build.result == 'success' && (needs.global-certification.result == 'success' || (needs.publish-mode.outputs.fast_track == 'true' && needs.global-certification.result == 'skipped')) }}`,
  'catalog-lighthouse':
    "${{ !cancelled() && needs.publish-mode.result == 'success' && needs.publish-mode.outputs.fast_track == 'true' && needs.site-build.result == 'success' && needs.hostinger-deployment.result == 'success' }}",
};

/** FC 116: publish-mode only reads. */
const PUBLISH_MODE_PERMISSIONS = {
  contents: 'read',
  checks: 'read',
  statuses: 'read',
  actions: 'read',
};

/** The decision of publish-mode: read only, its output false without a verdict, its step guarded. */
function publishModeViolations(job: ParsedJob | undefined): string[] {
  if (job === undefined) return ['the publish-mode job is missing'];
  const violations: string[] = [];
  const granted = Object.entries(job.permissions ?? {});
  const expected = Object.entries(PUBLISH_MODE_PERMISSIONS);
  if (
    granted.length !== expected.length ||
    granted.some(
      ([scope, level]) =>
        !expected.some(([name, read]) => name === scope && read === level)
    )
  ) {
    violations.push('publish-mode must hold read permissions only');
  }
  if (
    job.outputs?.fast_track !==
    "${{ steps.decide.outputs.fast_track || 'false' }}"
  ) {
    violations.push('publish-mode must answer false without a verdict');
  }
  const decide = job.steps?.find((step) => step.id === 'decide');
  if (
    decide?.if !== CATALOG_DISPATCH_IF ||
    decide.run !== 'bun scripts/decideCatalogFastTrack.ts'
  ) {
    violations.push(
      'publish-mode must run decideCatalogFastTrack.ts only for a catalog_only dispatch on main outside a maintenance window'
    );
  }
  return violations;
}

/** What the fast lane still checks: SEO before the upload, Lighthouse after the deploy. */
function fastLaneCheckViolations(
  jobs: Readonly<Record<string, ParsedJob | undefined>>
): string[] {
  const violations: string[] = [];
  const build = jobs['site-build']?.steps ?? [];
  const seo = build.findIndex(
    (step) => step.run === 'bun scripts/verifySeoOut.ts out'
  );
  const upload = build.findIndex(
    (step) => step.name === 'Upload the production site'
  );
  if (seo === -1 || seo > upload) {
    violations.push(
      'site-build must run verifySeoOut.ts on out/ before it uploads the site'
    );
  }
  const after = jobs['catalog-lighthouse'];
  const measured = after?.steps?.some(
    (step) =>
      step.run ===
      'bun scripts/runSeoLighthouse.ts http://localhost:3100 --production-out out'
  );
  const forgiven = [after, ...(after?.steps ?? [])].some(
    (part) => part?.['continue-on-error'] !== undefined
  );
  if (!measured || forgiven) {
    violations.push(
      'catalog-lighthouse must measure the published site and never hide a failure'
    );
  }
  return violations;
}

/**
 * FC 116 (A08 s): the fast lane of the catalog never lowers a gate. (1) `catalog_only` is off
 * unless asked; (2) publish-mode only reads, answers false without a verdict and judges only a
 * dispatch on main; (3) every job that tests code is skipped on that answer alone, so a push, a
 * pull request or a maintenance window always runs them; (4) the certification, the API release,
 * the deploy and the check after it hold their exact conditions ({@link FAST_LANE_IFS}); and (5)
 * the SEO of the real site is checked before the upload and its speed after the deploy.
 *
 * @param deploy - Text of deploy.yml.
 * @returns Human-readable violations; empty when conformant.
 */
export function catalogFastTrackViolations(deploy: string): string[] {
  const workflow = parse(deploy) as {
    on?: { workflow_dispatch?: { inputs?: Record<string, unknown> } };
    jobs: Record<string, ParsedJob | undefined>;
  };
  const { jobs } = workflow;
  const violations: string[] = [];
  const input = workflow.on?.workflow_dispatch?.inputs?.catalog_only as
    { type?: string; default?: unknown } | undefined;
  if (input?.type !== 'boolean' || input.default !== false) {
    violations.push(
      'the catalog_only dispatch input must be a boolean that defaults to false'
    );
  }
  violations.push(...publishModeViolations(jobs['publish-mode']));
  for (const name of FULL_RUN_JOBS) {
    const job = jobs[name];
    if (
      [job?.needs].flat().join() !== 'publish-mode' ||
      job?.if !== FULL_RUN_IF
    ) {
      violations.push(
        `the ${name} job must be skipped only by publish-mode: if: ${FULL_RUN_IF}`
      );
    }
  }
  for (const [name, condition] of Object.entries(FAST_LANE_IFS)) {
    if (jobs[name]?.if !== condition) {
      violations.push(`the ${name} job must keep its condition: ${condition}`);
    }
    if (![jobs[name]?.needs].flat().includes('publish-mode')) {
      violations.push(`the ${name} job must wait for publish-mode`);
    }
  }
  violations.push(...fastLaneCheckViolations(jobs));
  return violations;
}

/** FC 121 T1.1 V: the Apache image of deploy.yml, pinned by the digest of its multi-arch index. */
const HTTPD_IMAGE_PIN = /^httpd:2\.4@sha256:[0-9a-f]{64}$/u;

/** FC 121 T1.1 U: any `httpd:` image reference; `httpd.conf` and `httpd-foreground` never match. */
const HTTPD_IMAGE_TOKEN = /(?<![\w$-])httpd:[^\s"']*/gu;

/** FC 121 T1.1 U: an image reference to httpd that names its digest. */
const HTTPD_PINNED_TOKEN = /^httpd:[^\s"'@]+@sha256:[0-9a-f]{64}$/u;

/** What {@link httpdImageDigestViolations} reads of deploy.yml. */
interface HttpdWorkflow {
  env?: Record<string, unknown>;
  jobs?: Record<
    string,
    | {
        env?: Record<string, unknown>;
        steps?: {
          name?: string;
          env?: Record<string, unknown>;
          run?: string;
        }[];
      }
    | undefined
  >;
}

/**
 * The `httpd:` image references of a text that do not name a digest (FC 121 T1.1 U).
 *
 * @param path - Where the text comes from, for the message.
 * @param text - A workflow.
 */
function looseHttpdImages(path: string, text: string): string[] {
  return [...text.matchAll(HTTPD_IMAGE_TOKEN)]
    .map(([token]) => token)
    .filter((token) => !HTTPD_PINNED_TOKEN.test(token))
    .map(
      (token) => `${path} names the image ${token} without its @sha256 digest`
    );
}

/**
 * FC 140 T1.1 P: the line that downloads the Apache image before it is run, in 3 attempts with 5
 * and 10 seconds between them. The last failure fails the step.
 */
const HTTPD_IMAGE_PULL =
  'for attempt in 1 2 3; do docker pull "$HTTPD_IMAGE" && break; [ "$attempt" -eq 3 ] && exit 1; sleep $((attempt * 5)); done';

/** Whether a script downloads the Apache image, with its attempts, before its first `docker run`. */
function pullsHttpdFirst(run: string): boolean {
  const lines = run.split(/\r?\n/u).map((line) => line.trim());
  const pull = lines.indexOf(HTTPD_IMAGE_PULL);
  return (
    pull !== -1 &&
    pull <
      lines.findIndex(
        (line) => !line.startsWith('#') && line.includes('docker run')
      )
  );
}

/**
 * One step of deploy.yml under FC 121 T1.1: it never declares HTTPD_IMAGE again (V), and a
 * `docker run` of Apache takes `"$HTTPD_IMAGE"` (R), downloaded before with its attempts (FC 140 P).
 *
 * @param job - Name of its job, for the message.
 * @param step - The step as parsed.
 */
function httpdStepViolations(
  job: string,
  step: { name?: string; env?: Record<string, unknown>; run?: string }
): string[] {
  const label = `the step «${step.name ?? '(unnamed)'}» of ${job}`;
  const violations: string[] = [];
  if (step.env && 'HTTPD_IMAGE' in step.env) {
    violations.push(`${label} must not declare HTTPD_IMAGE again`);
  }
  const run = step.run ?? '';
  const servesApache = run.includes('docker run') && /httpd|apache2/u.test(run);
  // The download names the image too, so it does not count as the image that is run.
  if (
    servesApache &&
    !run.replaceAll(HTTPD_IMAGE_PULL, '').includes('"$HTTPD_IMAGE"')
  ) {
    violations.push(`${label} must serve Apache from "$HTTPD_IMAGE"`);
  }
  if (servesApache && !pullsHttpdFirst(run)) {
    violations.push(
      `${label} must download "$HTTPD_IMAGE" in 3 attempts before it serves Apache`
    );
  }
  return violations;
}

/**
 * FC 121 (A08 t): the Apache of the E2E and Lighthouse servers is one pinned image.
 * V: deploy.yml declares `HTTPD_IMAGE: httpd:2.4@sha256:<64 hex>` in its top `env:` and no job
 * or step declares it again (a shadow would swap the image under the same name). R: every
 * `docker run` that serves Apache, however many there are, takes `"$HTTPD_IMAGE"`. P (FC 140):
 * that step downloads the image first, in 3 attempts. U: no
 * workflow names an `httpd:` image without its digest. Whether the digest is that of the
 * multi-arch index is not in the text: F0 proves it from the registry and F1 audits it.
 *
 * @param deploy - Text of deploy.yml.
 * @param otherWorkflows - The other workflows, by path.
 * @returns Human-readable violations; empty when conformant.
 */
export function httpdImageDigestViolations(
  deploy: string,
  otherWorkflows: ReadonlyMap<string, string>
): string[] {
  const workflow = parse(deploy) as HttpdWorkflow;
  const violations: string[] = [];
  const image = workflow.env?.HTTPD_IMAGE;
  if (typeof image !== 'string' || !HTTPD_IMAGE_PIN.test(image)) {
    violations.push(
      'deploy.yml must declare HTTPD_IMAGE: httpd:2.4@sha256:<64 hex> in its top env'
    );
  }
  for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
    if (job?.env && 'HTTPD_IMAGE' in job.env) {
      violations.push(`the ${name} job must not declare HTTPD_IMAGE again`);
    }
    for (const step of job?.steps ?? []) {
      violations.push(...httpdStepViolations(name, step));
    }
  }
  violations.push(...looseHttpdImages('deploy.yml', deploy));
  for (const [path, text] of otherWorkflows) {
    violations.push(...looseHttpdImages(path, text));
  }
  return violations;
}
