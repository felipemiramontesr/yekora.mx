import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SSH_NETWORK_PATTERN, SSH_REFUSAL_PATTERN } from './sshConnectGate';
import {
  apiReleaseDeployKeyViolations,
  catalogDataIsolationViolations,
  catalogFastTrackViolations,
  auditCronViolations,
  backupRpoCheckViolations,
  catalogFreshnessViolations,
  dependabotAutomergeViolations,
  dependabotViolations,
  dependencyViolations,
  deployWorkflowViolations,
  ghRepoContextViolations,
  lazyAdminChunkViolations,
  mentionsSelfHosted,
  migrationsWorkflowViolations,
  sandboxPurgeWorkflowViolations,
  networkIdleViolations,
  serviceWorkerViolations,
  deployRetryWorkflowViolations,
  originSecretViolations,
  hostingerSshResilienceViolations,
  httpdImageDigestViolations,
  unpinnedActions,
  waitForApiViolations,
  workflowTriggers,
  yamlSyntaxViolations,
} from './workflowGuards';

const OWNER = 'felipemiramontesr';
const SHA = 'a'.repeat(40);
const migrations = readFileSync('.github/workflows/db-migrations.yml', 'utf8');
const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8');
// Line endings normalized: a Windows checkout writes CRLF, and some needles span lines.
const automerge = readFileSync(
  '.github/workflows/dependabot-automerge.yml',
  'utf8'
).replace(/\r\n/g, '\n');

describe('yamlSyntaxViolations (A08 i: GitHub refuses invalid YAML outright)', () => {
  it('accepts every committed workflow and the Dependabot config', () => {
    for (const path of [
      '.github/workflows/deploy.yml',
      '.github/workflows/db-migrations.yml',
      '.github/workflows/dependency-audit-cron.yml',
      '.github/workflows/backup-rpo-check.yml',
      '.github/dependabot.yml',
    ]) {
      expect(yamlSyntaxViolations(readFileSync(path, 'utf8'))).toEqual([]);
    }
  });

  it('refuses a duplicate key, as the second timeout-minutes of run 41374309856', () => {
    const job = [
      'jobs:',
      '  migrate:',
      '    timeout-minutes: 20',
      '    environment: production-db',
      '    timeout-minutes: 20',
    ].join('\n');
    expect(yamlSyntaxViolations(job)).toEqual([
      'invalid YAML: Map keys must be unique at line 5, column 5:',
    ]);
  });

  it('refuses broken indentation', () => {
    expect(
      yamlSyntaxViolations('jobs:\n  a:\n    x: 1\n   y: 2\n')
    ).not.toEqual([]);
  });
});

describe('workflowTriggers', () => {
  it('reads the block form', () => {
    expect(
      workflowTriggers(
        'name: x\non:\n  push:\n    branches: [main]\n  pull_request:\njobs:\n'
      )
    ).toEqual(['push', 'pull_request']);
  });

  it('reads the inline and list forms', () => {
    expect(workflowTriggers('on: push\n')).toEqual(['push']);
    expect(workflowTriggers('on: [push, schedule]\n')).toEqual([
      'push',
      'schedule',
    ]);
  });

  it('is empty without an on: key', () => {
    expect(workflowTriggers('name: x\n')).toEqual([]);
  });
});

describe('unpinnedActions', () => {
  it('reports tags and branches, accepts full SHAs', () => {
    expect(
      unpinnedActions(
        `steps:\n  - uses: actions/checkout@v5\n  - uses: a/b@${SHA} # v1\n    uses: c/d@main\n`
      )
    ).toEqual(['actions/checkout@v5', 'c/d@main']);
  });
});

describe('mentionsSelfHosted', () => {
  it('finds a self-hosted target but ignores comments', () => {
    expect(mentionsSelfHosted('runs-on: [self-hosted, yekora-db]\n')).toBe(
      true
    );
    expect(
      mentionsSelfHosted('# never self-hosted here\nruns-on: ubuntu\n')
    ).toBe(false);
  });
});

describe('deployWorkflowViolations (FC 009 · K-13: API checks always on)', () => {
  const SMOKE = '- name: 🔥 Smoke test — apiv1.yekora.mx serves this commit';

  it('the real deploy.yml is conformant', () => {
    expect(deployWorkflowViolations(deploy)).toEqual([]);
  });

  it('flags the retired switch, a conditional smoke test and an optional catalog read', () => {
    const READ =
      'run: bun scripts/fetchCatalogSnapshot.ts --out "$RUNNER_TEMP/catalog-snapshot.json"';
    const tampered = deploy
      .replace(SMOKE, `${SMOKE}\n        if: vars.API_LIVE == 'true'`)
      // FC 107 F2: the read of catalog-data made optional behind the switch.
      .replace(READ, `run: \${{ vars.API_LIVE == 'true' && 'x' || '' }}`);
    expect(deployWorkflowViolations(tampered)).toEqual([
      'the retired API_LIVE switch is back (K-13)',
      'the apiv1.yekora.mx smoke test must not be conditional',
      'the site build must always read the catalog from catalog-data (scripts/fetchCatalogSnapshot.ts)',
      'the site-build job must run: bun scripts/fetchCatalogSnapshot.ts --out "$RUNNER_TEMP/catalog-snapshot.json"',
    ]);
  });

  it('flags a conditional smoke test under any other condition', () => {
    const tampered = deploy.replace(SMOKE, `${SMOKE}\n        if: false`);
    expect(deployWorkflowViolations(tampered)).toEqual([
      'the apiv1.yekora.mx smoke test must not be conditional',
    ]);
  });

  it('flags a missing smoke test', () => {
    expect(
      deployWorkflowViolations(deploy.replace(SMOKE, '- name: other'))
    ).toContain('the apiv1.yekora.mx smoke test is missing');
  });
});

describe('deployWorkflowViolations (FC 105 F3b · A08: production photos come from the API)', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const CHECK =
    '      - name: Refuse the fixture photos in the production site (FC 105 F3b, A08)\n        # Only a build of the E2E fixture publishes out/v1/media/; production reads the API.\n        run: test ! -e out/v1/media\n';
  // FC 107 F2: the first of the two builds (site-build) reads the file fetchCatalogSnapshot wrote.
  const BUILD_ENV =
    '          CATALOG_SNAPSHOT_FILE: ${{ runner.temp }}/catalog-snapshot.json\n';
  const MISSING =
    'the production site build must run "run: test ! -e out/v1/media" before it uploads out/ (FC 105 F3b)';

  it('the real deploy.yml checks out/ before it uploads it', () => {
    expect(lf).toContain(CHECK);
    expect(deployWorkflowViolations(lf)).toEqual([]);
  });

  it('flags a production build that sets the media origin', () => {
    const tampered = lf.replace(
      BUILD_ENV,
      `${BUILD_ENV}          NEXT_PUBLIC_MEDIA_ORIGIN: ''\n`
    );
    expect(deployWorkflowViolations(tampered)).toEqual([
      'the production site build must not set NEXT_PUBLIC_MEDIA_ORIGIN (FC 105 F3b)',
    ]);
  });

  it('flags a missing check, and a check after the upload', () => {
    expect(deployWorkflowViolations(lf.replace(CHECK, ''))).toEqual([MISSING]);
    const late = lf
      .replace(CHECK, '')
      .replace(
        '          retention-days: 1\n\n  e2e-validation:',
        `          retention-days: 1\n${CHECK}\n  e2e-validation:`
      );
    expect(late).toContain(CHECK);
    expect(deployWorkflowViolations(late)).toEqual([MISSING]);
  });
});

describe('deployWorkflowViolations (FC 025 · FC 026: one job per piece of work)', () => {
  // The tampering below writes `\n`; a Windows checkout of the file may carry `\r\n`.
  const lf = deploy.replace(/\r\n/g, '\n');
  // global-certification's needs as Prettier prints it, and the same list on one line.
  const NEEDS_BLOCK = /( {4}needs:\n {6}\[\n)((?: {8}[\w-]+,\n)+)( {6}\])/;
  const ONE_LINE =
    '    needs: [static-analysis, dependency-audit, frontend-validation, tooling-validation, backend-validation, database-validation, security-scan, e2e-validation, seo-lighthouse, e2e-stack-validation, sonar-scan]';
  const SITE_TESTS = '      - name: Site tests (app, components, lib)\n';

  it.each([
    [
      'the Backend job switched off again',
      (w: string) =>
        w.replace(
          '  backend-validation:\n',
          '  backend-validation:\n    if: false\n'
        ),
      ['the backend-validation job is switched off (if: false)'],
    ],
    [
      'the Database job moved off GitHub Ubuntu',
      (w: string) =>
        w.replace(
          /( {2}database-validation:\n(?: {4}(?!runs-on).*\n)*) {4}runs-on: ubuntu-24\.04/,
          '$1    runs-on: ubuntu-22.04'
        ),
      ['the database-validation job must run on ubuntu-24.04'],
    ],
    [
      // The first MariaDB image of the file is the Database job's.
      'the Database job on another MariaDB, without its real-SQL suite',
      (w: string) =>
        w
          .replace('image: mariadb:11.8.9', 'image: mariadb:10.4')
          .replace('vitest run --config vitest.db.config.ts', 'echo skipped'),
      [
        'the database-validation job must run: image: mariadb:11.8.9',
        'the database-validation job must run: vitest run --config vitest.db.config.ts',
      ],
    ],
    [
      'a secret scan that no longer asks for verified secrets only',
      (w: string) =>
        w.replace('extra_args: --only-verified', 'extra_args: --json'),
      ['the security-scan job must run: extra_args: --only-verified'],
    ],
    [
      'static analysis without its type check',
      (w: string) => w.replace('bun run typecheck >', 'true >'),
      ['the static-analysis job must run: bun run typecheck'],
    ],
    [
      'the Frontend job building the API again',
      (w: string) =>
        w.replace(
          SITE_TESTS,
          '      - name: Build API bundle\n        run: bun run --cwd apps/api build\n' +
            SITE_TESTS
        ),
      [
        'the frontend-validation job must test the site only (no apps/api, no scripts/)',
      ],
    ],
    [
      'the Frontend job running the tooling tests again',
      (w: string) =>
        w.replace(
          SITE_TESTS,
          '      - name: Tooling\n        run: bunx vitest run scripts/\n' +
            SITE_TESTS
        ),
      [
        'the frontend-validation job must test the site only (no apps/api, no scripts/)',
      ],
    ],
    [
      'the Frontend job split into shards again',
      (w: string) =>
        w.replace(
          '    name: 🎨 Frontend (Next.js) Verification\n',
          '    name: 🎨 Frontend (Next.js) Verification\n    strategy:\n      matrix:\n        shard: [1, 2]\n'
        ),
      ['the frontend-validation job must be one job, without a matrix'],
    ],
    [
      'the Frontend job running every test',
      (w: string) =>
        w.replace(
          'vitest run --config vitest.frontend.config.ts',
          'vitest run'
        ),
      [
        'the frontend-validation job must run: vitest run --config vitest.frontend.config.ts',
      ],
    ],
    [
      'the E2E browsers waiting for the Frontend job again',
      (w: string) =>
        w.replace(
          '    needs: [e2e-build]\n',
          '    needs: [e2e-build, frontend-validation]\n'
        ),
      [
        'the e2e-validation job must wait for e2e-build, found: e2e-build, frontend-validation',
      ],
    ],
    [
      'the real-stack lane waiting for the Frontend job',
      (w: string) =>
        w.replace(
          '    name: 🧪 E2E · Real Stack (Site + API + MariaDB 11.8.9)\n    needs: [publish-mode]\n',
          '    name: 🧪 E2E · Real Stack (Site + API + MariaDB 11.8.9)\n    needs: [frontend-validation]\n'
        ),
      [
        'the e2e-stack-validation job must wait for publish-mode, found: frontend-validation',
      ],
    ],
    [
      // The first browser cache of the file is the matrix lane's.
      'a browser lane without its cache',
      (w: string) =>
        w.replace('path: ~/.cache/ms-playwright', 'path: ~/.cache/other'),
      ['the e2e-validation job must run: ~/.cache/ms-playwright'],
    ],
    [
      'a real-stack lane that no longer checks the database behind /health',
      (w: string) =>
        w.replace('.status == "ok" and .db == "connected"', '.status == "ok"'),
      [
        'the e2e-stack-validation job must run: .status == "ok" and .db == "connected"',
      ],
    ],
    [
      'a certification that no longer waits for the real-stack lane',
      (w: string) => w.replace('        e2e-stack-validation,\n', ''),
      ['global-certification must wait for: e2e-stack-validation'],
    ],
    [
      'a one-line needs that leaves out the Backend job',
      (w: string) =>
        w.replace(NEEDS_BLOCK, ONE_LINE.replace('backend-validation, ', '')),
      ['global-certification must wait for: backend-validation'],
    ],
    [
      'a certification that waits for nothing',
      (w: string) => w.replace(NEEDS_BLOCK, ''),
      [
        'global-certification must wait for: static-analysis, dependency-audit, frontend-validation, tooling-validation, backend-validation, database-validation, security-scan, e2e-validation, seo-lighthouse, e2e-stack-validation, sonar-scan',
      ],
    ],
    [
      'a certification that no longer waits for the SEO gate (FC 091)',
      (w: string) => w.replace('        seo-lighthouse,\n', ''),
      ['global-certification must wait for: seo-lighthouse'],
    ],
    [
      'the SEO gate waiting for the Frontend job',
      (w: string) =>
        w.replace(
          "    needs: [e2e-build]\n    runs-on: ubuntu-24.04\n    timeout-minutes: 15\n    steps:\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd # v5\n      - name: Setup Node.js\n        uses: actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6\n        with:\n          node-version: '24'\n      - name: Setup Bun\n        uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2\n        with:\n          bun-version: '1.3.14'\n      - name: Install dependencies\n        run: bun install --frozen-lockfile\n      - name: Download the static site\n        uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8\n        with:\n          name: e2e-static-out\n          path: out\n      - name: T1.1",
          "    needs: [e2e-build, frontend-validation]\n    runs-on: ubuntu-24.04\n    timeout-minutes: 15\n    steps:\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd # v5\n      - name: Setup Node.js\n        uses: actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6\n        with:\n          node-version: '24'\n      - name: Setup Bun\n        uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2\n        with:\n          bun-version: '1.3.14'\n      - name: Install dependencies\n        run: bun install --frozen-lockfile\n      - name: Download the static site\n        uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8\n        with:\n          name: e2e-static-out\n          path: out\n      - name: T1.1"
        ),
      [
        'the seo-lighthouse job must wait for e2e-build, found: e2e-build, frontend-validation',
      ],
    ],
    [
      'an SEO gate without the static check of out/',
      (w: string) =>
        // The first check of the file is site-build's, under rule s).
        w.replace(
          /( {2}seo-lighthouse:\n[\s\S]*?)bun scripts\/verifySeoOut\.ts out/,
          '$1echo skipped'
        ),
      ['the seo-lighthouse job must run: bun scripts/verifySeoOut.ts out'],
    ],
    [
      'an SEO gate without Lighthouse on a phone',
      (w: string) =>
        w.replace(
          'bun scripts/runSeoLighthouse.ts http://localhost:3100',
          'echo skipped'
        ),
      [
        'the seo-lighthouse job must run: bun scripts/runSeoLighthouse.ts http://localhost:3100',
      ],
    ],
    [
      'an SEO gate switched off',
      (w: string) =>
        w.replace('  seo-lighthouse:\n', '  seo-lighthouse:\n    if: false\n'),
      ['the seo-lighthouse job is switched off (if: false)'],
    ],
    [
      'an SEO gate with no time limit',
      (w: string) =>
        w.replace(
          "    needs: [e2e-build]\n    runs-on: ubuntu-24.04\n    timeout-minutes: 15\n    steps:\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd # v5\n      - name: Setup Node.js\n        uses: actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6\n        with:\n          node-version: '24'\n      - name: Setup Bun\n        uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2\n        with:\n          bun-version: '1.3.14'\n      - name: Install dependencies\n        run: bun install --frozen-lockfile\n      - name: Download the static site\n        uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8\n        with:\n          name: e2e-static-out\n          path: out\n      - name: T1.1",
          "    needs: [e2e-build]\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd # v5\n      - name: Setup Node.js\n        uses: actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6\n        with:\n          node-version: '24'\n      - name: Setup Bun\n        uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2\n        with:\n          bun-version: '1.3.14'\n      - name: Install dependencies\n        run: bun install --frozen-lockfile\n      - name: Download the static site\n        uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8\n        with:\n          name: e2e-static-out\n          path: out\n      - name: T1.1"
        ),
      ['the seo-lighthouse job must have timeout-minutes: 15, found: none'],
    ],
    [
      'a missing Backend job',
      (w: string) => w.replace('  backend-validation:\n', '  api-checks:\n'),
      [
        'the backend-validation job is missing',
        'the backend-validation job must have timeout-minutes: 15, found: none',
      ],
    ],
    [
      'a contract check that no longer compares with the base',
      (w: string) =>
        w.replace('--base $RUNNER_TEMP/base-openapi.json', '--no-base'),
      [
        'the backend-validation job must run: --base $RUNNER_TEMP/base-openapi.json',
      ],
    ],
    [
      'a contract check that ignores the log of the base',
      (w: string) =>
        w.replace(
          'git show "$BASE_SHA:apps/api/contract-breaks.json"',
          'git show "$BASE_SHA:apps/api/other.json"'
        ),
      [
        'the backend-validation job must run: git show "$BASE_SHA:apps/api/contract-breaks.json"',
      ],
    ],
    [
      'a workflow that cancels runs of main too',
      (w: string) =>
        w.replace(
          "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
          '  cancel-in-progress: true'
        ),
      [
        'the workflow must cancel older runs of a pull request only (concurrency)',
      ],
    ],
    [
      'a release that can be cancelled',
      (w: string) =>
        w.replace(
          '      group: api-release\n      cancel-in-progress: false',
          '      group: api-release\n      cancel-in-progress: true'
        ),
      ['the api-release job must never be cancelled'],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    expect(deployWorkflowViolations(tampered)).toEqual(expected);
  });

  it('accepts the full needs list on one line too', () => {
    expect(deployWorkflowViolations(lf.replace(NEEDS_BLOCK, ONE_LINE))).toEqual(
      []
    );
  });

  it('ignores apps/api and scripts/ in a comment of the Frontend job', () => {
    const commented = lf.replace(
      SITE_TESTS,
      '      # apps/api is the Backend job; scripts/ is the CI Tooling job.\n' +
        SITE_TESTS
    );
    expect(deployWorkflowViolations(commented)).toEqual([]);
  });
});

describe('migrationsWorkflowViolations (T1.2 · R1)', () => {
  it('the real db-migrations.yml is conformant', () => {
    expect(migrationsWorkflowViolations(migrations, OWNER)).toEqual([]);
  });

  it('the real deploy.yml never reaches the self-hosted runner', () => {
    expect(mentionsSelfHosted(deploy)).toBe(false);
  });

  it.each([
    ['push', 'workflow_dispatch:\n  push:'],
    ['pull_request_target', 'workflow_dispatch:\n  pull_request_target:'],
    ['schedule', 'workflow_dispatch:\n  schedule:'],
  ])('flags an automatic trigger (%s)', (_event, triggers) => {
    const tampered = migrations.replace('workflow_dispatch:', triggers);
    expect(migrationsWorkflowViolations(tampered, OWNER)[0]).toMatch(
      /^triggers must be workflow_dispatch only/
    );
  });

  it('flags a missing environment, a missing actor guard and an unpinned action', () => {
    const tampered = migrations
      .replace('environment: production-db', 'environment: staging')
      .replace(`[ "$ACTOR" = "${OWNER}" ]`, 'true')
      .replace(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5');
    expect(migrationsWorkflowViolations(tampered, OWNER)).toEqual([
      'the migrate job must run in environment production-db',
      `the actor guard for ${OWNER} is missing`,
      'actions/checkout@v5 is not pinned by full commit SHA',
    ]);
  });

  it('flags a run title that does not name the migration file', () => {
    const tampered = migrations.replace(
      'run-name: 🏛️ ${{ inputs.migration_file }}',
      'run-name: 🏛️ DB migrations'
    );
    expect(migrationsWorkflowViolations(tampered, OWNER)).toEqual([
      'the run title must name the migration file (Archon convention)',
    ]);
  });

  it.each([
    [
      'a fingerprint computed another way',
      'LINE=$(bun scripts/dbParityCheck.ts)',
      'LINE=$(mysql < scripts/sql/schemaFingerprint.sql)',
      'the schema fingerprint must come from scripts/dbParityCheck.ts',
    ],
    [
      'a fingerprint skipped on a skip run',
      "if: always() && steps.connect.outcome == 'success'",
      "if: steps.plan.outputs.decision == 'apply' && steps.connect.outcome == 'success'",
      'the schema fingerprint must run on apply and on skip',
    ],
    [
      'an apply that does not wait for the backup',
      "if: steps.plan.outputs.decision == 'skip' || steps.backup.outcome == 'success'",
      'if: always()',
      'an apply must wait for the backup, and a skip must still print its counters',
    ],
    [
      'a summary without the Rule 23 line',
      '| Huella de esquema PROD (Regla 23) |',
      '| Huella |',
      'the summary must print the Rule 23 fingerprint line',
    ],
    [
      'a verdict re-written in bash',
      'import { workflowVerdict } from "./scripts/lib/dbParity.ts"',
      'import { other } from "./x.ts"',
      'the T1.2 verdict must come from workflowVerdict (scripts/lib/dbParity.ts)',
    ],
  ])('FC 015 · flags %s', (_case, from, to, violation) => {
    expect(migrations).toContain(from);
    expect(
      migrationsWorkflowViolations(migrations.replace(from, to), OWNER)
    ).toEqual([violation]);
  });

  it('flags a workflow without triggers', () => {
    expect(migrationsWorkflowViolations('name: x\n', OWNER)[0]).toBe(
      'triggers must be workflow_dispatch only, found: none'
    );
  });

  it.each([
    [
      'migrate on a GitHub runner',
      'runs-on: [self-hosted, yekora-db]',
      'runs-on: ubuntu-24.04',
      'the migrate job must run on [self-hosted, yekora-db], found: ubuntu-24.04',
    ],
    [
      'migrate on another self-hosted label',
      'runs-on: [self-hosted, yekora-db]',
      'runs-on: [self-hosted, other]',
      'the migrate job must run on [self-hosted, yekora-db], found: [self-hosted, other]',
    ],
    [
      'authorize on the database host',
      'runs-on: ubuntu-24.04',
      'runs-on: [self-hosted, yekora-db]',
      'the authorize job must run on ubuntu-24.04, found: [self-hosted, yekora-db]',
    ],
    [
      'authorize without a runner',
      '    runs-on: ubuntu-24.04',
      '',
      'the authorize job must run on ubuntu-24.04, found: none',
    ],
  ])('FC 017 T2 · flags %s', (_case, from, to, violation) => {
    expect(migrations).toContain(from);
    expect(
      migrationsWorkflowViolations(migrations.replace(from, to), OWNER)
    ).toEqual([violation]);
  });

  it('FC 017 T2 · ignores runs-on outside the jobs block and keys of nested maps', () => {
    const extra = migrations
      .replace('jobs:', 'defaults:\n  runs-on-note:\n    runs-on: x\njobs:')
      .replace(
        '  migrate:',
        '  migrate:\n    strategy:\n      runs-on: nested'
      );
    expect(migrationsWorkflowViolations(extra, OWNER)).toEqual([]);
  });
});

const auditCron = readFileSync(
  '.github/workflows/dependency-audit-cron.yml',
  'utf8'
).replace(/\r\n/g, '\n');
const dependabot = readFileSync('.github/dependabot.yml', 'utf8');

describe('auditCronViolations (FC 016 · daily dependency audit, A08)', () => {
  it('the real dependency-audit-cron.yml is conformant', () => {
    expect(auditCronViolations(auditCron)).toEqual([]);
  });

  it.each([
    [
      'a push trigger',
      'workflow_dispatch:',
      'workflow_dispatch:\n  push:',
      'triggers must be schedule and workflow_dispatch, found: push, schedule, workflow_dispatch',
    ],
    [
      'a floating runner',
      'runs-on: ubuntu-24.04',
      'runs-on: ubuntu-latest',
      'every job must run on ubuntu-24.04',
    ],
    [
      'an unpinned action',
      'actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd',
      'actions/checkout@v5',
      'actions/checkout@v5 is not pinned by full commit SHA',
    ],
    [
      'another audit command',
      'run: bun scripts/dependencyAuditGate.ts',
      'run: bun audit',
      'it must run scripts/dependencyAuditGate.ts',
    ],
    [
      'an Issue opened on every run',
      'if: failure()',
      'if: always()',
      'the security Issue must be opened only when the audit fails',
    ],
  ])('flags %s', (_case, from, to, violation) => {
    expect(auditCron).toContain(from);
    expect(auditCronViolations(auditCron.replace(from, to))).toEqual([
      violation,
    ]);
  });

  it.each([
    [
      'an issue closed on any outcome',
      'if: success()',
      'if: always()',
      'the issue must close only when the audit is back to zero',
    ],
    [
      'no automatic close',
      'gh issue close',
      'gh issue view',
      'a clean audit must close the security issue',
    ],
    [
      'another fix command',
      'run: bun scripts/securityAutoFix.ts',
      'run: bun update',
      'the autofix job must run scripts/securityAutoFix.ts',
    ],
    [
      'an autofix after a passing audit',
      "if: failure() && needs.audit.result == 'failure'",
      'if: always()',
      'the autofix job must run only after a failed audit',
    ],
    [
      'a checkout that keeps the repository token',
      'persist-credentials: false',
      'persist-credentials: true',
      'the autofix checkout must not keep the repository token',
    ],
    [
      'auto-merge without the required check',
      '🔱 Yekora Global Certification',
      'anything',
      'auto-merge must be gated on the Global Certification check',
    ],
    [
      'a direct merge',
      'gh pr merge --repo "${REPO}" "${BRANCH}" --auto --squash',
      'gh pr merge --repo "${REPO}" "${BRANCH}" --squash',
      'patch PRs must merge through GitHub auto-merge, never directly',
    ],
    [
      'a write token for the repository',
      'issues: write\n    steps:\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd # v5\n        with:',
      'pull-requests: write\n    steps:\n      - uses: actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd # v5\n        with:',
      'the repository token must not get contents or pull-requests write',
    ],
    [
      'a production secret',
      'secrets.SECURITY_AUTOFIX_TOKEN',
      'secrets.SSH_PRIVATE_KEY',
      'only secrets.SECURITY_AUTOFIX_TOKEN may reach the audit workflow',
    ],
  ])('FC 036: flags %s', (_case, from, to, violation) => {
    expect(auditCron).toContain(from);
    expect(auditCronViolations(auditCron.replace(from, to))).toContain(
      violation
    );
  });

  it('FC 036: flags a merge that skips auto-merge anywhere in the workflow', () => {
    expect(
      auditCronViolations(`${auditCron}\n          gh pr merge 12 --admin\n`)
    ).toContain(
      'a PR may only be merged with --auto (behind the required check)'
    );
  });

  it('flags a self-hosted runner, which also fails the runner rule', () => {
    expect(
      auditCronViolations(
        auditCron.replace(
          'runs-on: ubuntu-24.04',
          'runs-on: [self-hosted, yekora-db]'
        )
      )
    ).toEqual([
      'every job must run on ubuntu-24.04',
      'it must never target a self-hosted runner',
    ]);
  });

  it('flags a workflow without triggers or jobs', () => {
    expect(auditCronViolations('name: x\n')).toEqual([
      'triggers must be schedule and workflow_dispatch, found: none',
      'every job must run on ubuntu-24.04',
      'it must run scripts/dependencyAuditGate.ts',
      'the security Issue must be opened only when the audit fails',
      'the issue must close only when the audit is back to zero',
      'a clean audit must close the security issue',
      'the autofix job must run scripts/securityAutoFix.ts',
      'the autofix job must run only after a failed audit',
      'auto-merge must be gated on the Global Certification check',
      'patch PRs must merge through GitHub auto-merge, never directly',
      'the autofix checkout must not keep the repository token',
      'the token-expiration-check job is missing (FC 038)',
      'the audit job must have timeout-minutes: 15, found: none',
      'the autofix job must have timeout-minutes: 15, found: none',
      'the token-expiration-check job must have timeout-minutes: 5, found: none',
    ]);
  });

  it.each([
    [
      'a watch that does not run the checker',
      'run: bun scripts/checkTokenExpiration.ts',
      'run: echo skipped',
      'token-expiration-check must run scripts/checkTokenExpiration.ts',
    ],
    [
      'a watch skipped when the audit is at zero',
      '    # Its own job, no needs: it runs on every daily run, with the audit at zero or not.\n    if: always()',
      '    if: failure()',
      'token-expiration-check must run on every daily run (if: always())',
    ],
    [
      'a watch that waits for the audit',
      '  token-expiration-check:\n',
      '  token-expiration-check:\n    needs: audit\n',
      'token-expiration-check must not wait for another job',
    ],
    [
      'a watch that inspects another token',
      'TOKEN_TO_CHECK: ${{ secrets.SECURITY_AUTOFIX_TOKEN }}',
      'TOKEN_TO_CHECK: ${{ github.token }}',
      'token-expiration-check must inspect SECURITY_AUTOFIX_TOKEN itself',
    ],
  ])('FC 038: flags %s', (_case, from, to, violation) => {
    expect(auditCron).toContain(from);
    expect(auditCronViolations(auditCron.replace(from, to))).toContain(
      violation
    );
  });

  it('FC 038: flags a missing watch job', () => {
    const without = auditCron.slice(
      0,
      auditCron.indexOf('  token-expiration-check:')
    );
    expect(auditCronViolations(without)).toContain(
      'the token-expiration-check job is missing (FC 038)'
    );
  });
});

describe('dependabotAutomergeViolations (FC 037 · patches only, Ω decides the rest)', () => {
  it('the real dependabot-automerge.yml is conformant', () => {
    expect(dependabotAutomergeViolations(automerge)).toEqual([]);
  });

  it.each([
    [
      'another trigger (pull_request_target runs with write tokens on fork code)',
      'pull_request:',
      'pull_request_target:',
      'the only trigger must be pull_request, found: pull_request_target',
    ],
    [
      'any PR author',
      "github.event.pull_request.user.login == 'dependabot[bot]' && github.actor == 'dependabot[bot]'",
      'true',
      'it must act only on PRs opened and pushed by dependabot[bot]',
    ],
    [
      'an unreviewed fetch-metadata',
      'dependabot/fetch-metadata@25dd0e34f4fe68f24cc83900b1fe3fe149efef98',
      'dependabot/fetch-metadata@v3',
      'it must use dependabot/fetch-metadata@25dd0e34f4fe68f24cc83900b1fe3fe149efef98',
    ],
    [
      'auto-merge of a minor',
      "if: steps.metadata.outputs.update-type == 'version-update:semver-patch'",
      "if: steps.metadata.outputs.update-type != 'version-update:semver-major'",
      'auto-merge must be enabled for patches only',
    ],
    [
      'the repository token (the merge would not deploy)',
      'GH_TOKEN: ${{ secrets.SECURITY_AUTOFIX_TOKEN }}',
      'GH_TOKEN: ${{ github.token }}',
      'auto-merge must be enabled with SECURITY_AUTOFIX_TOKEN (the repository token does not deploy)',
    ],
    [
      'auto-merge without the required check',
      '🔱 Yekora Global Certification',
      'anything',
      'auto-merge must be gated on the Global Certification check',
    ],
    [
      'a direct merge',
      'gh pr merge --auto --squash',
      'gh pr merge --squash',
      'a patch must merge through GitHub auto-merge',
    ],
    [
      'no hold for a minor or major',
      'requires-omega-approval',
      'needs-review',
      'a minor or major update must be held for Ω',
    ],
    [
      'a write token for code',
      'issues: write',
      'contents: write',
      'the repository token must not get contents write',
    ],
    [
      'another secret',
      'secrets.SECURITY_AUTOFIX_TOKEN',
      'secrets.SSH_PRIVATE_KEY',
      'only secrets.SECURITY_AUTOFIX_TOKEN may reach the auto-merge workflow',
    ],
    [
      'a floating runner',
      'runs-on: ubuntu-24.04',
      'runs-on: ubuntu-latest',
      'every job must run on ubuntu-24.04',
    ],
    [
      'no time limit',
      'timeout-minutes: 5',
      'timeout-minutes: 60',
      'the automerge job must have timeout-minutes: 5, found: 60',
    ],
  ])('flags %s', (_case, from, to, violation) => {
    expect(automerge).toContain(from);
    expect(
      dependabotAutomergeViolations(automerge.replaceAll(from, to))
    ).toContain(violation);
  });

  it('flags an unpinned action and a merge without --auto anywhere', () => {
    const tampered = `${automerge}\n      - uses: actions/checkout@v5\n      - run: gh pr merge 7 --admin\n`;
    expect(dependabotAutomergeViolations(tampered)).toEqual(
      expect.arrayContaining([
        'actions/checkout@v5 is not pinned by full commit SHA',
        'a PR may only be merged with --auto (behind the required check)',
      ])
    );
  });

  it('flags a self-hosted runner and a workflow with no trigger', () => {
    expect(
      dependabotAutomergeViolations(
        automerge.replace(
          'runs-on: ubuntu-24.04',
          'runs-on: [self-hosted, yekora-db]'
        )
      )
    ).toContain('every job must run on ubuntu-24.04');
    expect(dependabotAutomergeViolations('name: x\n')).toContain(
      'the only trigger must be pull_request, found: none'
    );
  });
});

describe('ghRepoContextViolations (FC 138 · A08 u)', () => {
  const HOLD = 'gh label create x --force';
  const CHECKOUT = `      - uses: actions/checkout@${SHA}\n`;
  const ENV = '    env:\n      GH_REPO: ${{ github.repository }}\n';
  /** A job whose step runs these lines, with these texts before it and around it. */
  const workflow = (
    run: string,
    { before = '', after = '', job = '', top = '', env = '' } = {}
  ) =>
    `${top}jobs:\n  hold:\n${job}    steps:\n${before}      - name: Hold\n${env}        run: |\n${run
      .split('\n')
      .map((line) => `          ${line}\n`)
      .join('')}${after}`;
  const stepEnv = (value: string) =>
    `        env:\n          GH_REPO: ${value}\n`;
  const FROM_CONTEXT = stepEnv('${{ github.repository }}');
  const MISSING =
    'the step «Hold» of hold runs gh with no repository (GH_REPO, --repo or an earlier checkout): ';

  it.each([
    // C, E, F of T1.1
    [false, false, false],
    [false, false, true],
    [false, true, false],
    [false, true, true],
    [true, false, false],
    [true, false, true],
    [true, true, false],
    [true, true, true],
  ])(
    'T1.1: checkout before %s, GH_REPO %s, named in the line %s',
    (checkout, variable, inline) => {
      const run = inline ? `${HOLD} --repo o/r` : HOLD;
      const text = workflow(run, {
        before: checkout ? CHECKOUT : '',
        env: variable ? FROM_CONTEXT : '',
      });
      expect(ghRepoContextViolations(text)).toEqual(
        checkout || variable || inline ? [] : [`${MISSING}${run}`]
      );
    }
  );

  it('takes GH_REPO from the workflow or from the job, never an empty one', () => {
    const top = 'env:\n  GH_REPO: o/r\n';
    expect(ghRepoContextViolations(workflow(HOLD, { top }))).toEqual([]);
    expect(ghRepoContextViolations(workflow(HOLD, { job: ENV }))).toEqual([]);
    for (const value of ["''", "'  '", '']) {
      expect(
        ghRepoContextViolations(workflow(HOLD, { env: stepEnv(value) }))
      ).toHaveLength(1);
    }
  });

  it('a checkout after the command, or in another job, does not count', () => {
    expect(
      ghRepoContextViolations(workflow(HOLD, { after: CHECKOUT }))
    ).toHaveLength(1);
    const elsewhere = `${workflow(HOLD)}  other:\n    steps:\n${CHECKOUT}`;
    expect(ghRepoContextViolations(elsewhere)).toHaveLength(1);
  });

  it.each([
    'gh issue list -R o/r',
    'gh issue list --repo="o/r"',
    'GH_REPO=o/r gh issue list',
    'gh issue create --title x \\\n  --repo o/r',
    '# gh label create x',
    'gh pr comment "${PR_URL}" --body x',
    'echo done',
  ])('accepts %j', (run) => {
    expect(ghRepoContextViolations(workflow(run))).toEqual([]);
  });

  it.each([
    'gh issue list # --repo o/r',
    'NUMBER=$(gh issue list --label security)',
    'GH_REPO="" gh label list',
  ])('refuses %j', (run) => {
    expect(ghRepoContextViolations(workflow(run))).toEqual([
      `${MISSING}${run}`,
    ]);
  });

  it('names a step with no name, and reads a file with no jobs, no steps or no valid YAML', () => {
    expect(
      ghRepoContextViolations(
        `jobs:\n  hold:\n    steps:\n      - run: ${HOLD}\n`
      )
    ).toEqual([`${MISSING.replace('Hold', '(unnamed)')}${HOLD}`]);
    for (const text of [
      '',
      'name: x\n',
      'jobs:\n  hold:\n',
      'jobs:\n  hold:\n    uses: ./x.yml\n',
    ]) {
      expect(ghRepoContextViolations(text)).toEqual([]);
    }
    expect(ghRepoContextViolations('jobs:\n  a: 1\n  a: 2\n')).toEqual([
      expect.stringMatching(/^invalid YAML: /),
    ]);
  });

  it('the real workflows of Dependabot and of the daily audit are conformant', () => {
    expect(ghRepoContextViolations(automerge)).toEqual([]);
    expect(ghRepoContextViolations(auditCron)).toEqual([]);
  });

  it.each([
    [false, false, false],
    [false, false, true],
    [false, true, false],
    [false, true, true],
    [true, false, false],
    [true, false, true],
    [true, true, false],
    [true, true, true],
  ])(
    'T1.2: the hold for Ω with a checkout %s, GH_REPO %s, named in the line %s',
    (checkout, variable, inline) => {
      const line = '          GH_REPO: ${{ github.repository }}\n';
      const steps = '    steps:\n';
      const create = 'gh label create requires-omega-approval';
      let text = automerge.replaceAll('\r\n', '\n');
      for (const part of [line, steps, create]) expect(text).toContain(part);
      if (!variable) text = text.replace(line, '');
      if (inline) text = text.replace(create, `${create} --repo "\${REPO}"`);
      if (checkout) text = text.replace(steps, `${steps}${CHECKOUT}`);
      const found = dependabotAutomergeViolations(text);
      const forbidden = 'it must never check out the code of a Dependabot PR';
      expect(found.includes(forbidden)).toBe(checkout);
      expect(found.length === 0).toBe(!checkout && (variable || inline));
    }
  );
});

describe('dependabotViolations (FC 016 · Archon policy, T2)', () => {
  it('the real dependabot.yml is conformant', () => {
    expect(dependabotViolations(dependabot)).toEqual([]);
  });

  it.each([
    [
      'the npm ecosystem (would not update bun.lock)',
      '- package-ecosystem: bun',
      '- package-ecosystem: npm',
      'the ecosystem must be bun (it updates bun.lock)',
    ],
    [
      'majors allowed',
      '- version-update:semver-major',
      '- version-update:semver-patch',
      'major updates must be ignored for every dependency',
    ],
    [
      'majors ignored for one package only',
      "- dependency-name: '*'",
      "- dependency-name: 'next'",
      'major updates must be ignored for every dependency',
    ],
    [
      'a missing group',
      'production-patches:',
      'production-everything:',
      'the group production-patches is missing',
    ],
  ])('flags %s', (_case, from, to, violation) => {
    expect(dependabot).toContain(from);
    expect(dependabotViolations(dependabot.replace(from, to))).toEqual([
      violation,
    ]);
  });
});

describe('FC 026 Enmienda 5–8 · shards, no wait-on, service workers', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const PROBE =
    'for attempt in $(seq 1 30); do curl -fsS http://localhost:3100 --connect-timeout 5 --max-time 10 > /dev/null && break; sleep 2; done; curl -fsS http://localhost:3100 --connect-timeout 5 --max-time 10 > /dev/null';

  it('flags a missing E2E shard', () => {
    expect(
      deployWorkflowViolations(
        lf.replace("          - { project: 'webkit', shard: '4/4' }\n", '')
      )
    ).toEqual([
      "the e2e-validation matrix lacks: { project: 'webkit', shard: '4/4' }",
    ]);
  });

  it('flags wait-on back in the workflow, and a probe without its final curl', () => {
    const violations = deployWorkflowViolations(
      lf.replace(PROBE, 'bunx wait-on http://localhost:3100 --timeout 60000')
    );
    expect(violations).toContain(
      'wait-on is back in deploy.yml (FC 026: curl probe instead)'
    );
    expect(violations).toContain(
      'the e2e-validation job must run: done; curl -fsS http://localhost:3100'
    );
  });

  it('dependencyViolations: wait-on stays out of package.json', () => {
    expect(dependencyViolations(readFileSync('package.json', 'utf8'))).toEqual(
      []
    );
    expect(
      dependencyViolations(
        JSON.stringify({ devDependencies: { 'wait-on': '^9.5.1' } })
      )
    ).toEqual(['wait-on is back in package.json (FC 026)']);
    expect(dependencyViolations('{}')).toEqual([]);
  });

  const files = () =>
    new Map(
      [
        'playwright.local.config.ts',
        'playwright.stack.config.ts',
        'e2e/pwa.spec.ts',
        'e2e/cart.spec.ts',
      ].map((path) => [path, readFileSync(path, 'utf8')])
    );

  it('serviceWorkerViolations: the real configs and suites are conformant', () => {
    expect(serviceWorkerViolations(files())).toEqual([]);
  });

  it('flags another suite that allows them, a config that does not block them and a PWA suite that cannot run its worker', () => {
    const tampered = files();
    tampered.set(
      'e2e/cart.spec.ts',
      "test.use({ serviceWorkers: 'allow' });\n// serviceWorkers: 'allow' in a comment is fine"
    );
    tampered.set('playwright.stack.config.ts', 'export default {};');
    tampered.set('e2e/pwa.spec.ts', '// no worker');
    expect(serviceWorkerViolations(tampered)).toEqual([
      'playwright.stack.config.ts must block service workers',
      'e2e/cart.spec.ts must not allow service workers',
      'e2e/pwa.spec.ts must allow the service worker it tests',
    ]);
  });

  it('networkIdleViolations (FC 039): the real suites never wait for an idle network', () => {
    const real = new Map(
      [
        'e2e/a11y.spec.ts',
        'e2e/catalog.spec.ts',
        'playwright.local.config.ts',
      ].map((path) => [path, readFileSync(path, 'utf8')])
    );
    expect(networkIdleViolations(real)).toEqual([]);
  });

  it('flags a networkidle wait in code, never in a comment', () => {
    const suites = new Map([
      ['e2e/a11y.spec.ts', "await page.waitForLoadState('networkidle');"],
      [
        'e2e/cart.spec.ts',
        "await page.goto('/', { waitUntil: 'networkidle' });",
      ],
      [
        'e2e/home.spec.ts',
        "// networkidle is not used here\n * networkidle neither\n/* or here */\nawait page.goto('/');",
      ],
    ]);
    expect(networkIdleViolations(suites)).toEqual([
      'e2e/a11y.spec.ts waits for networkidle (wait for page content)',
      'e2e/cart.spec.ts waits for networkidle (wait for page content)',
    ]);
  });
});

describe('FC 026 Enmienda 9 · time limits and a fast, bounded deploy', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const migrationsLf = migrations.replace(/\r\n/g, '\n');
  const cronLf = readFileSync(
    '.github/workflows/dependency-audit-cron.yml',
    'utf8'
  ).replace(/\r\n/g, '\n');
  // 282_AN · FC 104 T1.2: the API smoke and the site wait up to 300 s through waitForApi.ts.
  // FC 107 F2 (T1.4): both waits read the commit status yekora/api-release.
  const WAIT =
    'bun scripts/waitForApi.ts --github-status --repo ${{ github.repository }} --sha "$GITHUB_SHA" --max-seconds 300';
  const SITE_WAIT = `${WAIT} || { echo "FATAL: the site is not deployed."; exit 1; }`;
  const RELEASE_WAIT = `${WAIT} || exit 1`;

  it.each([
    [
      'a job back on GitHub default ceiling',
      (w: string) =>
        w
          .replace(
            '    name: 📦 API release (apiv1.yekora.mx)\n',
            '    name: 📦 API release (apiv1.yekora.mx)\n'
          )
          .replace(
            /( {2}api-release:\n(?:.*\n)*?) {4}timeout-minutes: 10\n/,
            '$1'
          ),
      ['the api-release job must have timeout-minutes: 10, found: none'],
    ],
    [
      'a job with another ceiling',
      (w: string) =>
        w.replace(
          /( {2}e2e-build:\n(?:.*\n)*?) {4}timeout-minutes: 15/,
          '$1    timeout-minutes: 60'
        ),
      ['the e2e-build job must have timeout-minutes: 15, found: 60'],
    ],
    [
      'a curl without its limits',
      (w: string) =>
        w.replace(
          'curl --connect-timeout 5 --max-time 10 -fsSI https://yekora.mx/',
          'curl -fsSI https://yekora.mx/'
        ),
      ['every curl needs --connect-timeout 5 --max-time 10: 1 without them'],
    ],
    [
      'an API smoke back on a fixed loop (FC 104 T1.2)',
      (w: string) =>
        w.replace(
          RELEASE_WAIT,
          'until curl --connect-timeout 5 --max-time 10 -fsS https://apiv1.yekora.mx/health; do sleep 3; done'
        ),
      [
        `the api-release smoke must run: ${WAIT}`,
        'every api-release smoke check must go through probe: 1 bare curl',
      ],
    ],
    [
      'a probe whose failed curl ends the step under bash -e (FC 104 T2.2 · FC 107 F2)',
      (w: string) =>
        w.replaceAll('"$@") || code=$?', '"$@")\n              code=$?'),
      ['the api-release smoke must run: "$@") || code=$?'],
    ],
    [
      'a probe that leaves no marker on a network failure (FC 104 T2.2)',
      (w: string) =>
        w.replace('bun scripts/waitForApi.ts --probe-exit "$code"; ', ''),
      [
        'the api-release smoke must run: bun scripts/waitForApi.ts --probe-exit "$code"',
      ],
    ],
    [
      'deploy.yml holding actions: write (FC 104: only deploy-retry.yml may)',
      (w: string) =>
        w.replace(
          '    permissions:\n      contents: read\n      statuses: read\n    concurrency:\n      group: api-release',
          '    permissions:\n      contents: read\n      statuses: read\n      actions: write\n    concurrency:\n      group: api-release'
        ),
      [
        'deploy.yml must never hold actions: write; only deploy-retry.yml may (FC 104)',
      ],
    ],
    [
      'a network job without its marker upload (FC 104 F0)',
      (w: string) =>
        w.replace(
          'name: apiv1-net-failure-api-release-attempt-',
          'name: apiv1-failure-api-release-attempt-'
        ),
      [
        'the api-release job must upload its network marker on failure only (FC 104)',
      ],
    ],
    [
      'a deploy without its SSH marker upload (FC 108 d)',
      (w: string) =>
        w.replace(
          'name: apiv1-net-failure-hostinger-deployment-attempt-',
          'name: apiv1-failure-hostinger-deployment-attempt-'
        ),
      [
        'the hostinger-deployment job must upload its network marker on failure only (FC 104)',
      ],
    ],
    [
      'a marker upload that also runs when the job passed (FC 104 F0)',
      (w: string) =>
        w.replace(
          /if: failure\(\)(\n.*\n.*\n {10}name: apiv1-net-failure-api-release-)/,
          'if: always()$1'
        ),
      [
        'the api-release job must upload its network marker on failure only (FC 104)',
      ],
    ],
    [
      'a marker upload that fails when the job left no marker (FC 104 F0)',
      (w: string) =>
        w.replace(
          /(name: apiv1-net-failure-api-release-.*\n.*\n {10})if-no-files-found: ignore/,
          '$1if-no-files-found: error'
        ),
      [
        'the api-release job must upload its network marker on failure only (FC 104)',
      ],
    ],
    [
      'a deploy that waits for the API release again in series',
      // The release job has the same needs line: only the deploy job's is changed.
      (w: string) =>
        w.replace(
          /( {2}hostinger-deployment:\n(?:.*\n)*?) {4}needs: \[publish-mode, global-certification, site-build\]/,
          '$1    needs: [publish-mode, global-certification, site-build, api-release]'
        ),
      [
        'the hostinger-deployment job must wait for publish-mode, global-certification and site-build only, found: publish-mode, global-certification, site-build, api-release',
      ],
    ],
    [
      'a deploy that syncs without waiting for the released API',
      (w: string) =>
        w.replace(
          SITE_WAIT,
          SITE_WAIT.replace('--max-seconds 300', '--max-seconds 30')
        ),
      [`the deploy must check before its rsync: ${WAIT}`],
    ],
    [
      'a browser cache keyed on the whole lockfile again',
      (w: string) =>
        w.replace("hashFiles('.playwright-version')", "hashFiles('bun.lock')"),
      [
        "every browser cache must use key: ${{ runner.os }}-playwright-${{ hashFiles('.playwright-version') }}",
      ],
    ],
    [
      'a lane that no longer writes the Playwright version',
      (w: string) =>
        w.replace(
          "run: node -p \"require('./package.json').devDependencies['@playwright/test']\" > .playwright-version",
          'run: echo skipped'
        ),
      [
        'the e2e-validation job must write .playwright-version from package.json',
      ],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    expect(deployWorkflowViolations(tampered)).toEqual(expected);
  });

  it('holds the migrations and the daily audit to their ceilings', () => {
    expect(
      migrationsWorkflowViolations(
        migrationsLf.replace(
          '    timeout-minutes: 20',
          '    timeout-minutes: 90'
        ),
        OWNER
      )
    ).toEqual(['the migrate job must have timeout-minutes: 20, found: 90']);
    expect(
      auditCronViolations(
        cronLf.replace('    timeout-minutes: 15', '    timeout-minutes: 360')
      )
    ).toEqual(['the audit job must have timeout-minutes: 15, found: 360']);
  });
});

describe('FC 026 Enmienda 10 · site built at t = 0, WebKit apt cache', () => {
  const lf = deploy.replace(/\r\n/g, '\n');

  it.each([
    [
      'a deploy that no longer takes the site from site-build',
      (w: string) =>
        w.replace(
          '        with:\n          name: prod-static-out\n          path: out\n',
          '        with:\n          name: other-site\n          path: out\n'
        ),
      ['the deploy must check before its rsync: name: prod-static-out'],
    ],
    [
      'a deploy that never rebuilds after an API change',
      (w: string) =>
        w.replace(
          'git diff --quiet "$BEFORE" "$GITHUB_SHA" -- apps/api; then',
          'true; then'
        ),
      [
        'the deploy must check before its rsync: git diff --quiet "$BEFORE" "$GITHUB_SHA" -- apps/api; then',
      ],
    ],
    [
      'a WebKit lane that no longer keeps its apt packages',
      (w: string) =>
        w.replace('sudo chown -R runner:docker /home/runner/apt-cache', 'true'),
      [
        'the e2e-validation job must run: sudo chown -R runner:docker /home/runner/apt-cache',
      ],
    ],
    [
      'a site-build job switched off',
      (w: string) =>
        w.replace('  site-build:\n', '  site-build:\n    if: false\n'),
      ['the site-build job is switched off (if: false)'],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    expect(deployWorkflowViolations(tampered)).toEqual(expected);
  });

  it('keeps the apt cache key out of the browser cache rule', () => {
    expect(lf).toContain(
      "key: ${{ runner.os }}-webkit-apt-${{ hashFiles('.playwright-version') }}"
    );
    expect(deployWorkflowViolations(lf)).toEqual([]);
  });
});

describe('lazyAdminChunkViolations (FC 043 T2.4 · catalog console on demand)', () => {
  const importer = 'components/account/AccountApp.tsx';
  const module = './catalog/CatalogConsole';
  const committed = readFileSync(importer, 'utf8');
  const lazy = [
    "import dynamic from 'next/dynamic';",
    'const CatalogConsole = dynamic(',
    `  () => import('${module}').then((m) => m.CatalogConsole),`,
    '  { ssr: false }',
    ');',
  ].join('\n');

  it('accepts the committed account area', () => {
    expect(lazyAdminChunkViolations(importer, committed, module)).toEqual([]);
  });

  it('accepts a lazy, client-only import', () => {
    expect(lazyAdminChunkViolations(importer, lazy, module)).toEqual([]);
  });

  it('refuses a static import, which puts the console in every buyer’s chunk', () => {
    expect(
      lazyAdminChunkViolations(
        importer,
        `import { CatalogConsole } from '${module}';`,
        module
      )
    ).toEqual([
      `${importer} imports ${module} statically`,
      `${importer} must load ${module} with dynamic(() => import(...))`,
      `${importer} must load ${module} with ssr: false`,
    ]);
  });

  it('refuses a dynamic import that is still rendered on the server', () => {
    expect(
      lazyAdminChunkViolations(
        importer,
        lazy.replace('ssr: false', 'ssr: true'),
        module
      )
    ).toEqual([`${importer} must load ${module} with ssr: false`]);
  });

  it('does not count an import written only in a comment', () => {
    expect(
      lazyAdminChunkViolations(
        importer,
        `// was: import { CatalogConsole } from '${module}';\n${lazy}`,
        module
      )
    ).toEqual([]);
  });
});

describe('FC 043 T2.5 · the API smoke retries a cold-start 503 and keeps the body', () => {
  const lf = deploy.replace(/\r\n/g, '\n');

  it('accepts the committed deploy.yml', () => {
    expect(deployWorkflowViolations(lf)).toEqual([]);
  });

  it.each([
    [
      'a probe that never retries',
      (w: string) =>
        w.replace('              [ "$status" = "503" ] || break\n', ''),
      ['the api-release smoke probe must have: [ "$status" = "503" ] || break'],
    ],
    [
      'a failure that no longer prints the answer',
      (w: string) =>
        w.replace(
          'echo "FATAL: $name → $status: $(head -c 2000 "$body")"',
          'echo "FATAL: $name → $status"'
        ),
      ['the api-release smoke probe must have: head -c 2000 "$body"'],
    ],
    [
      'a check that goes around the probe again',
      (w: string) =>
        w.replace(
          '          probe catalog 200 /tmp/catalog.json https://apiv1.yekora.mx/v1/catalog\n',
          '          curl --connect-timeout 5 --max-time 10 -fsS https://apiv1.yekora.mx/v1/catalog -o /tmp/catalog.json\n'
        ),
      ['every api-release smoke check must go through probe: 1 bare curl'],
    ],
    [
      'a pipeline without the Web Vitals budget (FC 043 T0.1)',
      (w: string) =>
        w.replace(
          ' --project=mobile-chrome --workers=1 e2e/perf.spec.ts',
          ' --project=mobile-chrome e2e/perf.spec.ts'
        ),
      [
        'the e2e-validation job must run: playwright test --config=playwright.local.config.ts --project=mobile-chrome --workers=1 e2e/perf.spec.ts',
      ],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    expect(deployWorkflowViolations(tampered)).toEqual(expected);
  });
});

describe('FC 084 T2.10, FC 085 T2.9, FC 087 F3, FC 088 F3 · every release proves the keyset lists mounted and closed', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const LOOP =
    'for path in inventory/movements inventory/summary orders catalog/products returns invoices/requests pricing/promotions pricing/coupons crm/customers crm/tags campaigns campaigns/deliverability retention/preview payments/mode/history maintenance mail/templates; do';

  it('accepts the committed deploy.yml, which asks every list without a session', () => {
    expect(lf).toContain(LOOP);
    expect(deployWorkflowViolations(lf)).toEqual([]);
  });

  it.each([
    [
      'a list that leaves the loop',
      (w: string) => w.replace(LOOP, LOOP.replace(' returns', '')),
      ['the api-release smoke must ask without a session: returns'],
    ],
    [
      'a smoke without the loop at all',
      (w: string) => w.replace(LOOP, 'for path in health; do'),
      [
        'the api-release smoke must ask without a session: inventory/movements',
        'the api-release smoke must ask without a session: inventory/summary',
        'the api-release smoke must ask without a session: orders',
        'the api-release smoke must ask without a session: catalog/products',
        'the api-release smoke must ask without a session: returns',
        'the api-release smoke must ask without a session: invoices/requests',
        'the api-release smoke must ask without a session: pricing/promotions',
        'the api-release smoke must ask without a session: pricing/coupons',
        'the api-release smoke must ask without a session: crm/customers',
        'the api-release smoke must ask without a session: crm/tags',
        'the api-release smoke must ask without a session: campaigns',
        'the api-release smoke must ask without a session: campaigns/deliverability',
        'the api-release smoke must ask without a session: retention/preview',
        'the api-release smoke must ask without a session: payments/mode/history',
        'the api-release smoke must ask without a session: maintenance',
        'the api-release smoke must ask without a session: mail/templates',
      ],
    ],
    [
      'the mail panel that leaves the loop (FC 102 F0)',
      (w: string) => w.replace(LOOP, LOOP.replace(' mail/templates;', ';')),
      ['the api-release smoke must ask without a session: mail/templates'],
    ],
    [
      'the maintenance window that leaves the loop (FC 099 F1)',
      (w: string) =>
        w.replace(
          LOOP,
          LOOP.replace(' maintenance mail/templates;', ' mail/templates;')
        ),
      ['the api-release smoke must ask without a session: maintenance'],
    ],
    [
      'the payments mode history that leaves the loop (FC 099 F0)',
      (w: string) =>
        w.replace(LOOP, LOOP.replace(' payments/mode/history', '')),
      [
        'the api-release smoke must ask without a session: payments/mode/history',
      ],
    ],
    [
      'the retention preview that leaves the loop (FC 096 T2.4)',
      (w: string) => w.replace(LOOP, LOOP.replace(' retention/preview', '')),
      ['the api-release smoke must ask without a session: retention/preview'],
    ],
    [
      'a campaigns read that leaves the loop (FC 088 F3)',
      (w: string) =>
        w.replace(LOOP, LOOP.replace(' campaigns/deliverability', '')),
      [
        'the api-release smoke must ask without a session: campaigns/deliverability',
      ],
    ],
    [
      'a CRM list that leaves the loop (FC 087 F3)',
      (w: string) => w.replace(LOOP, LOOP.replace(' crm/tags', '')),
      ['the api-release smoke must ask without a session: crm/tags'],
    ],
    [
      'a pricing list that leaves the loop (FC 085 T2.9)',
      (w: string) => w.replace(LOOP, LOOP.replace(' pricing/coupons', '')),
      ['the api-release smoke must ask without a session: pricing/coupons'],
    ],
    [
      'a probe that accepts any status',
      (w: string) =>
        w.replace(
          'probe "admin $path (no session)" 401',
          'probe "admin $path (no session)" 200'
        ),
      [
        'the api-release smoke must check: probe "admin $path (no session)" 401 /tmp/admin.json "https://apiv1.yekora.mx/v1/admin/$path"',
      ],
    ],
    [
      'a probe that no longer reads the problem body',
      (w: string) =>
        w.replace(
          "jq -e '.status == 401' /tmp/admin.json",
          "jq -e '.' /tmp/admin.json"
        ),
      [
        "the api-release smoke must check: jq -e '.status == 401' /tmp/admin.json",
      ],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    expect(deployWorkflowViolations(tampered)).toEqual(expected);
  });
});

describe('FC 099 F2 (T2.6) · the deploy maintenance window is opt-in and bracketed by the release', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const START = 'run: bun scripts/toggleDeployMaintenance.ts start';
  const END = 'run: bun scripts/toggleDeployMaintenance.ts end';
  const IF = 'if: ${{ inputs.maintenance_window == true }}';
  const TOKEN =
    'MAINTENANCE_DEPLOY_TOKEN: ${{ secrets.MAINTENANCE_DEPLOY_TOKEN }}';

  it('accepts the committed deploy.yml: off by default, start before the publish, end after the smoke', () => {
    expect(lf).toContain('maintenance_window:');
    expect(lf.indexOf(START)).toBeLessThan(
      lf.indexOf('- name: Publish to the api-release branch')
    );
    expect(lf.indexOf(END)).toBeGreaterThan(
      lf.indexOf('- name: 🔥 Smoke test — apiv1.yekora.mx serves this commit')
    );
    expect(deployWorkflowViolations(lf)).toEqual([]);
  });

  it.each([
    [
      'an input that defaults to true',
      (w: string) =>
        w.replace(
          'type: boolean\n        default: false',
          'type: boolean\n        default: true'
        ),
      [
        'the maintenance_window dispatch input must be a boolean that defaults to false',
      ],
    ],
    [
      'no input at all',
      (w: string) => w.replace('maintenance_window:', 'other_input:'),
      [
        'the maintenance_window dispatch input must be a boolean that defaults to false',
      ],
    ],
    [
      'a start that is gone',
      (w: string) => w.replace(START, 'run: echo start'),
      [
        'api-release must run toggleDeployMaintenance.ts start before the publish',
      ],
    ],
    [
      'an end before the smoke',
      (w: string) =>
        w
          .replace(END, 'run: echo end')
          .replace(
            '      - name: Publish to the api-release branch',
            `      - name: early end\n        ${IF}\n        ${END}\n      - name: Publish to the api-release branch`
          ),
      ['api-release must run toggleDeployMaintenance.ts end after the smoke'],
    ],
    [
      'a start that runs on every push',
      (w: string) =>
        w.replace(
          `${IF}\n        env:\n          ${TOKEN}\n        ${START}`,
          `env:\n          ${TOKEN}\n        ${START}`
        ),
      [
        'the maintenance start step must run only under maintenance_window, with the token from the secrets',
      ],
    ],
    [
      'an end whose token is pasted in',
      (w: string) =>
        w.replace(`${TOKEN}\n        ${END}`, `TOKEN: abc\n        ${END}`),
      [
        'the maintenance end step must run only under maintenance_window, with the token from the secrets',
      ],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    expect(deployWorkflowViolations(tampered)).toEqual(expected);
  });
});

describe('FC 090 T2.5 · the restore drill runs on every CI and the API carries the hourly backup', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const STEP =
    '- name: 🛡️ DR Restore Drill (RTO ≤ 15 min + media_blobs SHA-256)';
  const REHEARSE = 'bun scripts/restoreDbBackup.ts --rehearse --min-media 6';

  it('the real deploy.yml runs it', () => {
    expect(deployWorkflowViolations(lf)).toEqual([]);
  });

  it('flags a missing drill step', () => {
    expect(deployWorkflowViolations(lf.replace(STEP, '- name: other'))).toEqual(
      ['database-validation must run the DR Restore Drill step (FC 090)']
    );
  });

  it.each(["if: github.event_name == 'push'", 'continue-on-error: true'])(
    'flags a drill under %s',
    (line) => {
      expect(
        deployWorkflowViolations(lf.replace(STEP, `${STEP}\n        ${line}`))
      ).toEqual([
        'the DR Restore Drill must be unconditional and never allowed to fail',
      ]);
    }
  );

  it.each([
    'bun scripts/restoreDbBackup.ts --rehearse --min-media 5',
    'bun scripts/restoreDbBackup.ts --rehearse',
  ])('flags fewer than six images: %s', (command) => {
    expect(deployWorkflowViolations(lf.replace(REHEARSE, command))).toEqual([
      'the DR Restore Drill must run restoreDbBackup.ts --rehearse --min-media 6 or more',
    ]);
  });

  it('accepts more images than six', () => {
    expect(
      deployWorkflowViolations(
        lf.replace(REHEARSE, REHEARSE.replace('6', '12'))
      )
    ).toEqual([]);
  });

  it.each([
    [
      'MARIADB_CONTAINER: ${{ job.services.mariadb.id }}',
      'MARIADB_CONTAINER: x',
    ],
    ['DB_NAME: yekora_dr', 'DB_NAME: yekora_ci'],
    ['RESTORE_DB_NAME: yekora_restore', 'RESTORE_DB_NAME: yekora_ci'],
    ['exec docker exec -i -e MYSQL_PWD', 'exec mysql'],
    ['bun scripts/seedDrFixture.ts', 'echo no seed'],
    [String.raw`grep -qx '\[DR_DRILL_CERTIFIED\]' drill.log`, 'true'],
  ])('flags a drill without %s', (needle, other) => {
    expect(deployWorkflowViolations(lf.replace(needle, other))).toEqual([
      `the DR Restore Drill must hold: ${needle}`,
    ]);
  });

  it('flags a drill that does not migrate its own database', () => {
    expect(
      deployWorkflowViolations(
        lf.replace('bun scripts/migrateDb.ts > /dev/null', 'echo none')
      )
    ).toEqual(['the DR Restore Drill must hold: bun scripts/migrateDb.ts']);
  });

  it('flags an API release without the hourly backup', () => {
    const message =
      'api-release must bundle scripts/hourlyBackup.ts and publish hourlyBackup.mjs';
    expect(
      deployWorkflowViolations(
        lf.replace(' apps/api/dist/hourlyBackup.mjs release/', ' release/')
      )
    ).toEqual([message]);
    expect(
      deployWorkflowViolations(
        lf.replace(
          '--outfile apps/api/dist/hourlyBackup.mjs',
          '--outfile x.mjs'
        )
      )
    ).toEqual([message]);
  });

  it('reads the last step of the job too', () => {
    const [database, rest] = lf.split('\n  security-scan:');
    const before = database.slice(0, database.indexOf('      ' + STEP));
    const lastStepOnly = `${before}      ${STEP}\n        run: echo nothing\n\n  security-scan:${rest}`;
    expect(deployWorkflowViolations(lastStepOnly)).toContain(
      'the DR Restore Drill must hold: bun scripts/seedDrFixture.ts'
    );
  });
});

describe('backupRpoCheckViolations (FC 090 T2.4 · T2.5 · A08)', () => {
  const rpo = readFileSync(
    '.github/workflows/backup-rpo-check.yml',
    'utf8'
  ).replace(/\r\n/g, '\n');

  it('the real backup-rpo-check.yml is conformant', () => {
    expect(backupRpoCheckViolations(rpo)).toEqual([]);
  });

  it('flags every missing piece of an empty workflow', () => {
    expect(backupRpoCheckViolations('name: x\n')).toEqual([
      'triggers must be schedule and workflow_dispatch, found: none',
      'every job must run on ubuntu-24.04',
      'it must decide T1.2 with scripts/hourlyBackup.ts --verify',
      "it must hold: - cron: '15 * * * *'",
      'it must hold: run: rm -f ~/.ssh/yekora_backup',
      'it must hold: retention-days: 3',
      'it must hold: BACKUP_SSH_PRIVATE_KEY: ${{ secrets.BACKUP_SSH_PRIVATE_KEY }}',
      'it must hold: - name: 🛡️ A1 probe — the key only reads the backup folder',
      "the rpo-check job must be gated by if: vars.DR_HOURLY_BACKUP_ACTIVE == 'true'",
      'SSH must check the pinned host key (StrictHostKeyChecking=yes)',
      'the rpo-check job must have timeout-minutes: 10, found: none',
    ]);
  });

  it('flags a push trigger, a self-hosted runner and an unpinned action', () => {
    const tampered = rpo
      .replace('  workflow_dispatch:', '  workflow_dispatch:\n  push:')
      .replace('runs-on: ubuntu-24.04', 'runs-on: [self-hosted, yekora-db]')
      .replace(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5');
    expect(backupRpoCheckViolations(tampered)).toEqual([
      'triggers must be schedule and workflow_dispatch, found: push, schedule, workflow_dispatch',
      'every job must run on ubuntu-24.04',
      'it must never target a self-hosted runner',
      'actions/checkout@v5 is not pinned by full commit SHA',
    ]);
  });

  it.each([
    'secrets.SSH_PRIVATE_KEY',
    'RESTORE_PRIVATE_KEY',
    'RESTORE_BACKUP_KEY',
    'continue-on-error',
  ])('flags any use of %s, but not in a comment', (forbidden) => {
    const line = `\n      - run: echo \${{ ${forbidden} }}\n`;
    expect(backupRpoCheckViolations(`${rpo}${line}`)).toEqual([
      `it must never use ${forbidden}`,
    ]);
    expect(backupRpoCheckViolations(`${rpo}\n# ${forbidden}\n`)).toEqual([]);
  });

  it('flags a verdict taken without the tested script', () => {
    expect(
      backupRpoCheckViolations(
        rpo.replaceAll('bun scripts/hourlyBackup.ts --verify', 'echo ok')
      )
    ).toEqual(['it must decide T1.2 with scripts/hourlyBackup.ts --verify']);
  });
});

describe('catalogFreshnessViolations (FC 091 T1.3 · hourly freshness, A08)', () => {
  const freshness = readFileSync(
    '.github/workflows/catalog-freshness.yml',
    'utf8'
  ).replace(/\r\n/g, '\n');

  it('the real catalog-freshness.yml is conformant', () => {
    expect(catalogFreshnessViolations(freshness)).toEqual([]);
  });

  it.each([
    [
      'a push trigger',
      'workflow_dispatch:',
      'workflow_dispatch:\n  push:',
      'triggers must be schedule and workflow_dispatch, found: push, schedule, workflow_dispatch',
    ],
    [
      'another hour',
      "- cron: '45 * * * *'",
      "- cron: '0 3 * * *'",
      "it must run every hour at :45 (cron '45 * * * *')",
    ],
    [
      'a floating runner',
      'runs-on: ubuntu-24.04',
      'runs-on: ubuntu-latest',
      'every job must run on ubuntu-24.04',
    ],
    [
      'an unpinned action',
      'actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd',
      'actions/checkout@v5',
      'actions/checkout@v5 is not pinned by full commit SHA',
    ],
    [
      'another check',
      'run: bun scripts/checkCatalogFreshness.ts',
      'run: echo fresh',
      'it must run scripts/checkCatalogFreshness.ts',
    ],
    [
      'a run from any branch',
      "if: github.ref == 'refs/heads/main'",
      'if: always()',
      'it must run only from main',
    ],
    [
      'no permission to dispatch',
      'actions: write',
      'actions: read',
      'it needs exactly contents: read and actions: write',
    ],
    [
      'a write to the repository',
      'contents: read',
      'contents: write',
      'it needs exactly contents: read and actions: write',
    ],
    [
      'no time limit',
      'timeout-minutes: 10',
      'timeout-minutes: 30',
      'the freshness job must have timeout-minutes: 10, found: 30',
    ],
  ])('flags %s', (_case, from, to, violation) => {
    expect(freshness).toContain(from);
    expect(catalogFreshnessViolations(freshness.replace(from, to))).toContain(
      violation
    );
  });

  it('flags a self-hosted runner and a write to issues or pull requests', () => {
    const tampered = freshness.replace(
      'actions: write',
      'actions: write\n  issues: write'
    );
    expect(catalogFreshnessViolations(tampered)).toEqual([
      'it must not write to the repository, issues or pull requests',
    ]);
    expect(
      catalogFreshnessViolations(
        freshness.replace('ubuntu-24.04', 'self-hosted')
      )
    ).toContain('it must never target a self-hosted runner');
  });

  it('flags every missing piece of an empty workflow', () => {
    expect(catalogFreshnessViolations('name: x\n')).toEqual([
      'triggers must be schedule and workflow_dispatch, found: none',
      "it must run every hour at :45 (cron '45 * * * *')",
      'every job must run on ubuntu-24.04',
      'it must run scripts/checkCatalogFreshness.ts',
      'it must run only from main',
      'it needs exactly contents: read and actions: write',
      'the freshness job must have timeout-minutes: 10, found: none',
    ]);
  });
});

describe('sandboxPurgeWorkflowViolations (FC 098 T2.3)', () => {
  const purge = readFileSync('.github/workflows/sandbox-purge.yml', 'utf8');
  const check = (workflow: string) =>
    sandboxPurgeWorkflowViolations(workflow, OWNER);

  it('the real sandbox-purge.yml is conformant', () => {
    expect(check(purge)).toEqual([]);
  });

  it.each([
    ['on:\n', 'on:\n  push:\n', 'triggers must be workflow_dispatch only'],
    [`"$ACTOR" = "${OWNER}"`, '"$ACTOR" = "someone"', 'the actor guard'],
    ['environment: production-db', 'environment: none', 'production-db'],
    ['group: db-migrations-prod', 'group: purge', 'group of the migrations'],
    ['cancel-in-progress: false', 'cancel-in-progress: true', 'cancelled'],
    ['--in "$FILE" --verify', '--in "$FILE"', 'the backup must be verified'],
    [
      "&& steps.upload.outcome == 'success'",
      '',
      'wait for the uploaded backup',
    ],
    ["EXPECT='purge refused (NOTHING_TO_PURGE)'", "EXPECT=''", 'NOTHING_TO'],
    ['(${N} offending order(s))', '', 'every listed order'],
    [
      '--redact-order-numbers 2>&1 | tee preview.txt',
      '2>&1 | tee preview.txt',
      'redact order numbers',
    ],
    [
      '--execute --expect-fingerprint "$EXPECTED_FINGERPRINT"',
      '--execute',
      'only the approved batch',
    ],
    ['runs-on: [self-hosted, yekora-db]', 'runs-on: ubuntu-24.04', 'purge job'],
    ['needs: authorize', 'needs: []', 'wait for authorize'],
    ['timeout-minutes: 20', 'timeout-minutes: 60', 'timeout-minutes: 20'],
    [
      'actions/checkout@93cb6efe18208431cddfb8368fd83d5badbf9bfd',
      'actions/checkout@v5',
      'not pinned',
    ],
  ])('refuses %j changed to %j', (from, to, message) => {
    const tampered = purge.replace(/\r\n/g, '\n').replace(from, to);
    expect(check(tampered).join('\n')).toContain(message);
  });

  it('names everything an empty workflow lacks, and an order that deletes first', () => {
    const empty = check('name: x\n');
    expect(empty[0]).toContain('found: none');
    expect(empty.join('\n')).toContain('the authorize job must run on');
    const early = `run: bun scripts/purgeSandboxOrders.ts --execute --expect-fingerprint x\n${purge}`;
    expect(check(early).join('\n')).toContain(
      'the backup must be verified before the purge'
    );
  });
});

describe('FC 104 T2.1 · waitForApi.ts keeps its checks (A08 k)', () => {
  const source = readFileSync('scripts/waitForApi.ts', 'utf8');

  it('passes the real script', () => {
    expect(waitForApiViolations(source)).toEqual([]);
  });

  it.each([
    [
      'a wait that trusts the sha alone (FC 039)',
      "health?.status === 'ok' &&",
      "scripts/waitForApi.ts must keep: health?.status === 'ok' &&",
    ],
    [
      'a wait without the database',
      "health.db === 'connected' &&",
      "scripts/waitForApi.ts must keep: health.db === 'connected' &&",
    ],
    [
      'a request without its bound',
      'signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)',
      'scripts/waitForApi.ts must keep: signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)',
    ],
    [
      'a marker left on any failure',
      "probe.kind === 'network' ? deps.mark(probe.reason) : null",
      "scripts/waitForApi.ts must keep: probe.kind === 'network' ? deps.mark(probe.reason) : null",
    ],
  ])('flags %s', (_case, removed, expected) => {
    expect(waitForApiViolations(source.replace(removed, ''))).toEqual([
      expected,
    ]);
  });
});

describe('FC 104 F1 · A08 p) deploy-retry.yml and the origin road', () => {
  const retry = readFileSync(
    '.github/workflows/deploy-retry.yml',
    'utf8'
  ).replace(/\r\n/g, '\n');
  const lf = deploy.replace(/\r\n/g, '\n');
  const JOBS = [
    '🏗️ Production Site Build',
    '📦 API release (apiv1.yekora.mx)',
    '🚀 Deployment to Hostinger',
  ];

  it('passes the real workflows', () => {
    expect(deployRetryWorkflowViolations(retry, lf, JOBS)).toEqual([]);
    expect(originSecretViolations(lf, new Map())).toEqual([]);
  });

  it.each([
    [
      'another trigger',
      (w: string) =>
        w.replace(
          'on:\n  workflow_run:',
          'on:\n  workflow_dispatch:\n  workflow_run:'
        ),
      [
        'the only trigger must be workflow_run, found: workflow_dispatch, workflow_run',
      ],
    ],
    [
      'a third re-run',
      (w: string) =>
        w.replace(
          '&& github.event.workflow_run.run_attempt <= 5',
          '&& github.event.workflow_run.run_attempt <= 6'
        ),
      [
        "deploy-retry.yml must have: if: github.event.workflow_run.conclusion == 'failure' && github.event.workflow_run.head_branch == 'main' && (github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'workflow_dispatch') && github.event.workflow_run.run_attempt <= 5",
      ],
    ],
    [
      // FC 119: the cap of FC 118 would leave the re-runs on AWS without their attempts.
      'the cap from before FC 119',
      (w: string) =>
        w.replace(
          '&& github.event.workflow_run.run_attempt <= 5',
          '&& github.event.workflow_run.run_attempt <= 2'
        ),
      [
        "deploy-retry.yml must have: if: github.event.workflow_run.conclusion == 'failure' && github.event.workflow_run.head_branch == 'main' && (github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'workflow_dispatch') && github.event.workflow_run.run_attempt <= 5",
      ],
    ],
    [
      'a write to the repository',
      (w: string) => w.replace('  contents: read', '  contents: write'),
      [
        'deploy-retry.yml must have: contents: read',
        'deploy-retry.yml must hold actions: write and contents: read only',
      ],
    ],
    [
      'a self-hosted runner',
      (w: string) => w.replace('runs-on: ubuntu-24.04', 'runs-on: self-hosted'),
      [
        'every job of deploy-retry.yml must run on ubuntu-24.04',
        'deploy-retry.yml must never target a self-hosted runner',
      ],
    ],
    [
      'an action pinned by tag',
      (w: string) =>
        w.replace(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5'),
      ['actions/checkout@v5 is not pinned by full commit SHA'],
    ],
    [
      'another script',
      (w: string) =>
        w.replace(
          'bun scripts/decideDeployRetry.ts',
          'gh run rerun --failed "$RUN"'
        ),
      ['deploy-retry.yml must have: run: bun scripts/decideDeployRetry.ts'],
    ],
    [
      'no time limit',
      (w: string) => w.replace('    timeout-minutes: 12\n', ''),
      ['the decide job must have timeout-minutes: 12, found: none'],
    ],
    [
      // FC 118 T2.3: the limit from before the wait would leave it without room.
      'the time limit from before the wait',
      (w: string) =>
        w.replace('    timeout-minutes: 12\n', '    timeout-minutes: 10\n'),
      ['the decide job must have timeout-minutes: 12, found: 10'],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(retry);
    expect(tampered).not.toBe(retry);
    expect(deployRetryWorkflowViolations(tampered, lf, JOBS)).toEqual(expected);
  });

  it('flags a retried job whose name deploy.yml no longer has', () => {
    const renamed = lf.replace(
      'name: 🚀 Deployment to Hostinger',
      'name: Deployment to Hostinger'
    );
    expect(deployRetryWorkflowViolations(retry, renamed, JOBS)).toEqual([
      'the retried job «🚀 Deployment to Hostinger» is not a name: of deploy.yml',
    ]);
    expect(
      deployRetryWorkflowViolations(retry, lf, ['🏗 Production Site Build'])
    ).toEqual([
      'the retried job «🏗 Production Site Build» is not a name: of deploy.yml',
    ]);
  });

  it.each([
    [
      'the secret in a job that does not reach apiv1',
      (w: string) =>
        w.replace(
          /( {2}e2e-build:\n(?:.*\n)*? {4}steps:\n)/,
          '$1      - run: echo\n        env:\n          APIV1_ORIGIN_IP: ${{ secrets.APIV1_ORIGIN_IP }}\n'
        ),
      ['the e2e-build job must not receive APIV1_ORIGIN_IP'],
    ],
    [
      // FC 107 F2: the site build reads catalog-data; the origin road is api-release's only.
      'the secret back in the site build',
      (w: string) =>
        w.replace(
          '          CATALOG_SNAPSHOT_FILE: ${{ runner.temp }}/catalog-snapshot.json\n        run: bun run build\n',
          '          CATALOG_SNAPSHOT_FILE: ${{ runner.temp }}/catalog-snapshot.json\n          APIV1_ORIGIN_IP: ${{ secrets.APIV1_ORIGIN_IP }}\n        run: bun run build\n'
        ),
      ['the site-build job must not receive APIV1_ORIGIN_IP'],
    ],
    [
      'the secret pasted into a command',
      (w: string) =>
        w.replace(
          '          APIV1_ORIGIN_IP: ${{ secrets.APIV1_ORIGIN_IP }}\n          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n        run: |\n          set -uo pipefail\n',
          '          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n        run: |\n          set -uo pipefail\n          export APIV1_ORIGIN_IP=${{ secrets.APIV1_ORIGIN_IP }}\n'
        ),
      [
        'the api-release job must pass APIV1_ORIGIN_IP only as APIV1_ORIGIN_IP: ${{ secrets.APIV1_ORIGIN_IP }}',
        'the api-release job must take the origin road (APIV1_ORIGIN_IP: ${{ secrets.APIV1_ORIGIN_IP }})',
      ],
    ],
    [
      'a network job without the origin road',
      (w: string) =>
        w.replace(
          /( {2}api-release:\n(?:.*\n)*?) {10}APIV1_ORIGIN_IP: \$\{\{ secrets\.APIV1_ORIGIN_IP \}\}\n/,
          '$1'
        ),
      [
        'the api-release job must take the origin road (APIV1_ORIGIN_IP: ${{ secrets.APIV1_ORIGIN_IP }})',
      ],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    expect(originSecretViolations(tampered, new Map())).toEqual(expected);
  });

  it('flags an address written into --resolve, and a curl or an argument that skips TLS', () => {
    const address = ['203', '0', '113', '9'].join('.');
    expect(
      originSecretViolations(
        lf,
        new Map([
          ['scripts/a.ts', `const r = 'apiv1.yekora.mx:443:${address}';`],
          [
            '.github/workflows/x.yml',
            'run: curl -k https://apiv1.yekora.mx/health',
          ],
          ['.github/workflows/y.yml', '# curl -k is never used here'],
          ['scripts/b.ts', "spawn('curl', ['--insecure', url]);"],
          ['scripts/c.ts', '// never `-k` nor `--insecure`'],
        ])
      )
    ).toEqual([
      'scripts/a.ts writes an address into --resolve; it must come from APIV1_ORIGIN_IP',
      '.github/workflows/x.yml skips the TLS check (-k or --insecure)',
      'scripts/b.ts skips the TLS check (-k or --insecure)',
    ]);
  });
});

describe('apiReleaseDeployKeyViolations (A08 q, FC 107 F1)', () => {
  const release = deploy.replace(/\r\n/g, '\n');
  const others = new Map(
    [
      '.github/workflows/deploy-retry.yml',
      '.github/workflows/catalog-freshness.yml',
      '.github/workflows/dependency-audit-cron.yml',
    ].map((path) => [path, readFileSync(path, 'utf8')])
  );
  const key =
    '          API_RELEASE_DEPLOY_KEY: ${{ secrets.API_RELEASE_DEPLOY_KEY }}\n';

  it('passes the real workflows', () => {
    expect(apiReleaseDeployKeyViolations(release, others)).toEqual([]);
  });

  it.each([
    [
      'contents: write back on api-release',
      (w: string) =>
        w.replace(
          '    permissions:\n      contents: read\n      statuses: read\n    concurrency:\n      group: api-release',
          '    permissions:\n      contents: write\n      statuses: read\n    concurrency:\n      group: api-release'
        ),
      ['deploy.yml must not hold contents: write'],
    ],
    [
      'a host key accepted on first use',
      (w: string) =>
        w.replace(
          '-o StrictHostKeyChecking=yes',
          '-o StrictHostKeyChecking=accept-new'
        ),
      [
        'deploy.yml must never skip the SSH host key check',
        'the api-release publish must have: -o StrictHostKeyChecking=yes',
      ],
    ],
    [
      'the key handed to another job',
      (w: string) =>
        w.replace(
          '      - name: Install dependencies\n        run: bun install --frozen-lockfile\n      - name: Build the certified bundle',
          `      - name: Install dependencies\n        env:\n${key}        run: bun install --frozen-lockfile\n      - name: Build the certified bundle`
        ),
      [
        'api-release must pass the deploy key once, to its publish step, as API_RELEASE_DEPLOY_KEY: ${{ secrets.API_RELEASE_DEPLOY_KEY }}',
      ],
    ],
    [
      'the key missing from the publish',
      (w: string) => w.replace(key, ''),
      [
        'api-release must pass the deploy key once, to its publish step, as API_RELEASE_DEPLOY_KEY: ${{ secrets.API_RELEASE_DEPLOY_KEY }}',
      ],
    ],
    [
      'no pinned host key',
      (w: string) =>
        w.replace(
          'echo \'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\' > "$HOME/.ssh/yekora_known_hosts"',
          'ssh-keyscan github.com > "$HOME/.ssh/yekora_known_hosts"'
        ),
      [
        `the api-release publish must have: echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > "$HOME/.ssh/yekora_known_hosts"`,
      ],
    ],
    [
      'a push with the run token instead of the key',
      (w: string) =>
        w.replace(
          "git -C release push 'git@github.com:${{ github.repository }}.git' HEAD:refs/heads/api-release",
          'git -C release push origin HEAD:refs/heads/api-release'
        ),
      [
        "the api-release publish must have: git -C release push 'git@github.com:${{ github.repository }}.git' HEAD:refs/heads/api-release",
      ],
    ],
    [
      'a cleanup that runs only on success',
      (w: string) =>
        w.replace(
          '      - name: Remove the deploy key\n        # FC 107: whatever happened above, the key and its pinned host file leave the runner.\n        if: always()\n',
          '      - name: Remove the deploy key\n'
        ),
      [
        'api-release must remove the deploy key after the publish in a step that always runs',
      ],
    ],
    [
      'no cleanup at all',
      (w: string) =>
        w.replace('- name: Remove the deploy key', '- name: Tidy up'),
      [
        'api-release must remove the deploy key after the publish in a step that always runs',
      ],
    ],
  ])('refuses %s', (_case, tamper, expected) => {
    const tampered = tamper(release);
    expect(tampered).not.toBe(release);
    expect(apiReleaseDeployKeyViolations(tampered, others)).toEqual(expected);
  });

  it('refuses a job other than api-release that names the key', () => {
    const tampered = release.replace(
      '  api-release:\n',
      `  leak:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n        env:\n${key}  api-release:\n`
    );
    expect(apiReleaseDeployKeyViolations(tampered, others)).toEqual([
      'the leak job must not receive API_RELEASE_DEPLOY_KEY',
    ]);
  });

  it('refuses another workflow that names the key', () => {
    expect(
      apiReleaseDeployKeyViolations(
        release,
        new Map([['.github/workflows/x.yml', `env:\n${key}`]])
      )
    ).toEqual(['.github/workflows/x.yml must not name API_RELEASE_DEPLOY_KEY']);
  });

  it('refuses a deploy.yml without the api-release job, or whose cleanup and publish are its last steps', () => {
    const lastSteps = [
      'jobs:',
      '  api-release:',
      '    steps:',
      '      - name: Remove the deploy key',
      '        if: always()',
      '        run: rm -f "$HOME/.ssh/yekora_api_release"',
      '      - name: Publish to the api-release branch',
      '        env:',
      `  ${key.trimEnd()}`,
    ].join('\n');
    expect(apiReleaseDeployKeyViolations(lastSteps, new Map())).toContain(
      'api-release must remove the deploy key after the publish in a step that always runs'
    );
    expect(
      apiReleaseDeployKeyViolations('jobs:\n  other:\n    steps: []', new Map())
    ).toContain(
      'api-release must pass the deploy key once, to its publish step, as API_RELEASE_DEPLOY_KEY: ${{ secrets.API_RELEASE_DEPLOY_KEY }}'
    );
  });
});

describe('catalogDataIsolationViolations (A08 q, FC 107 F2)', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const others = new Map(
    [
      '.github/workflows/deploy-retry.yml',
      '.github/workflows/catalog-freshness.yml',
      '.github/workflows/dependency-audit-cron.yml',
    ].map((path) => [path, readFileSync(path, 'utf8')])
  );
  const api = new Map([
    [
      'apps/api/src/services/publishGates.ts',
      readFileSync('apps/api/src/services/publishGates.ts', 'utf8'),
    ],
  ]);
  const READ =
    'bun scripts/fetchCatalogSnapshot.ts --out "$RUNNER_TEMP/catalog-snapshot.json"';

  it('passes the real workflows and the API', () => {
    expect(catalogDataIsolationViolations(lf, others, api)).toEqual([]);
  });

  it.each([
    [
      'a trigger on catalog-data',
      (w: string) =>
        w.replace(
          '    branches: [main]\n',
          '    branches: [main, catalog-data]\n'
        ),
      [
        '.github/workflows/deploy.yml must read catalog-data only through scripts/fetchCatalogSnapshot.ts (no trigger, checkout or git read)',
      ],
    ],
    [
      'a git read of catalog-data without its provenance',
      (w: string) =>
        w.replace(
          `run: ${READ}`,
          'run: git show origin/catalog-data:snapshot.json > "$RUNNER_TEMP/catalog-snapshot.json"'
        ),
      [
        '.github/workflows/deploy.yml must read catalog-data only through scripts/fetchCatalogSnapshot.ts (no trigger, checkout or git read)',
        'the site-build job must read the catalog with scripts/fetchCatalogSnapshot.ts',
      ],
    ],
    [
      'a deploy that reads apiv1 again',
      (w: string) =>
        w.replace(
          '          BEFORE: ${{ github.event.before }}\n',
          '          BEFORE: ${{ github.event.before }}\n          CATALOG_API_URL: https://apiv1.yekora.mx\n'
        ),
      ['the hostinger-deployment job must not reach apiv1.yekora.mx (FC 107)'],
    ],
    [
      'an api-release without its external smoke of /health',
      (w: string) =>
        w.replace(
          'probe health 200 /tmp/health.json https://apiv1.yekora.mx/health',
          'true'
        ),
      [
        'api-release must keep its external smoke (C3): probe health 200 /tmp/health.json https://apiv1.yekora.mx/health',
      ],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    expect(catalogDataIsolationViolations(tampered, others, api)).toEqual(
      expected
    );
  });

  it('flags another workflow that checks catalog-data out, and an API that names the certification', () => {
    expect(
      catalogDataIsolationViolations(
        lf,
        new Map([
          [
            '.github/workflows/x.yml',
            '      - uses: actions/checkout@abc\n        with:\n          ref: catalog-data\n',
          ],
          [
            '.github/workflows/y.yml',
            '# catalog-data is named in a comment only\n',
          ],
        ]),
        new Map([
          [
            'apps/api/src/services/x.ts',
            "const context = '🔱 Yekora Global Certification';",
          ],
        ])
      )
    ).toEqual([
      '.github/workflows/x.yml must read catalog-data only through scripts/fetchCatalogSnapshot.ts (no trigger, checkout or git read)',
      'apps/api/src/services/x.ts must never name the Yekora Global Certification check',
    ]);
  });
});

describe('hostingerSshResilienceViolations (A08 r, FC 108)', () => {
  const lf = deploy.replace(/\r\n/g, '\n');

  it('passes the real deploy.yml', () => {
    expect(hostingerSshResilienceViolations(lf)).toEqual([]);
  });

  it.each([
    [
      'no ControlMaster (a)',
      (w: string) => w.replace('-o ControlMaster=auto ', ''),
      ['hostinger-deployment must open SSH with ControlMaster=auto'],
    ],
    [
      'no keepalive for the rsync (a)',
      (w: string) => w.replace('-o ServerAliveCountMax=4 ', ''),
      ['hostinger-deployment must open SSH with ServerAliveCountMax=4'],
    ],
    [
      'a master opened bare under bash -e (b, 1035_AN)',
      (w: string) =>
        w.replace(
          'ssh -M -N -f $SSH_OPTS "$SSH_USERNAME@$SSH_HOST" 2>"$err" || code=$?',
          'ssh -M -N -f $SSH_OPTS "$SSH_USERNAME@$SSH_HOST" 2>"$err"'
        ),
      [
        'the SSH connection step must have: ssh -M -N -f $SSH_OPTS "$SSH_USERNAME@$SSH_HOST" 2>"$err" || code=$?',
        'the SSH connection step must never run ssh -M or -O check bare under bash -e',
      ],
    ],
    [
      'a master checked bare under bash -e (b)',
      (w: string) =>
        w.replace(
          '            if [ "$code" -eq 0 ] && ssh -S "$SSH_CTRL" -O check "$SSH_USERNAME@$SSH_HOST" > /dev/null 2>&1; then',
          '            ssh -S "$SSH_CTRL" -O check "$SSH_USERNAME@$SSH_HOST"\n            if [ "$code" -eq 0 ]; then'
        ),
      [
        'the SSH connection step must have: if [ "$code" -eq 0 ] && ssh -S "$SSH_CTRL" -O check "$SSH_USERNAME@$SSH_HOST" > /dev/null 2>&1; then',
        'the SSH connection step must never run ssh -M or -O check bare under bash -e',
      ],
    ],
    [
      'a loop that retries any 255 again (b, T1.1 N, 1038_AN)',
      (w: string) =>
        w.replace(
          / {14}\|\| ! grep -qiE '[^']*' "\$err"; then/,
          '              ; then'
        ),
      [
        `the SSH connection step must have: || ! grep -qiE '${SSH_NETWORK_PATTERN}' "$err"; then`,
      ],
    ],
    [
      'a loop that forgets a refusal (b, T1.1 N)',
      (w: string) =>
        w.replace(
          'Authentication failed|FATAL A1\' "$err" \\',
          'Authentication failed\' "$err" \\'
        ),
      [
        `the SSH connection step must have: || grep -qiE '${SSH_REFUSAL_PATTERN}' "$err" \\`,
      ],
    ],
    [
      'no marker when the attempts run out (b, T1.1)',
      (w: string) =>
        w.replace(
          '          bun scripts/waitForApi.ts --ssh-exit "$code" --ssh-stderr-file "$err"\n',
          ''
        ),
      [
        'the SSH connection step must have: bun scripts/waitForApi.ts --ssh-exit "$code" --ssh-stderr-file "$err"',
      ],
    ],
    [
      'a timed-out ls ~ taken for «no shell» again (c, 1032_AN)',
      (w: string) =>
        w.replace(
          `$SSH_CMD "$SSH_USERNAME@$SSH_HOST" 'ls ~' > /dev/null 2>"$err" || code=$?`,
          `$SSH_CMD "$SSH_USERNAME@$SSH_HOST" 'ls ~' > /dev/null 2>&1 || code=$?`
        ),
      [
        `the A1 probe must have: $SSH_CMD "$SSH_USERNAME@$SSH_HOST" 'ls ~' > /dev/null 2>"$err" || code=$?`,
      ],
    ],
    [
      'a dropped ls ~ no longer told apart (c, T1.2 S)',
      (w: string) =>
        w.replace(
          'if [ "$code" -eq 255 ] || ! master_alive; then network_drop "$code" "ls ~"; fi',
          ''
        ),
      [
        'the A1 probe must have: if [ "$code" -eq 255 ] || ! master_alive; then network_drop "$code" "ls ~"; fi',
      ],
    ],
    [
      'an escape listing swallowed with || true (c, T1.2 E)',
      (w: string) =>
        w.replace(
          'LISTING=$(rsync --list-only -e "$SSH_CMD" "$SSH_USERNAME@$SSH_HOST:$outside" 2>"$err") || code=$?',
          'LISTING=$(rsync --list-only -e "$SSH_CMD" "$SSH_USERNAME@$SSH_HOST:$outside" 2>/dev/null || true)'
        ),
      [
        'the A1 probe must have: LISTING=$(rsync --list-only -e "$SSH_CMD" "$SSH_USERNAME@$SSH_HOST:$outside" 2>"$err") || code=$?',
        'the A1 probe must never swallow a failed check with || true',
      ],
    ],
    [
      'a cleanup that only runs on success (d)',
      (w: string) =>
        w.replace(
          /(- name: Close the SSH connection and remove the key from the runner\n {8})if: always\(\)/,
          '$1if: success()'
        ),
      ['the SSH cleanup must run always (if: always())'],
    ],
    [
      'a cleanup that leaves the socket (d)',
      (w: string) =>
        w.replace(
          'rm -f ~/.ssh/yekora_deploy ~/.ssh/yekora_ctrl "$RUNNER_TEMP/ssh-connect.err"',
          'rm -f ~/.ssh/yekora_deploy'
        ),
      [
        'the SSH cleanup must have: rm -f ~/.ssh/yekora_deploy ~/.ssh/yekora_ctrl "$RUNNER_TEMP/ssh-connect.err"',
      ],
    ],
  ])('flags %s', (_case, tamper, expected) => {
    expect(hostingerSshResilienceViolations(tamper(lf))).toEqual(expected);
  });

  it('flags an rsync that runs before the A1 probe', () => {
    const probeAt = lf.indexOf(
      '      - name: 🛡️ A1 probe — the key only reaches'
    );
    const rsyncAt = lf.indexOf(
      '      - name: 🚀 Deploy out/ to public_html via rsync'
    );
    const smokeAt = lf.indexOf(
      '      - name: 🔥 Smoke test — production serves this commit'
    );
    const swapped =
      lf.slice(0, probeAt) +
      lf.slice(rsyncAt, smokeAt) +
      lf.slice(probeAt, rsyncAt) +
      lf.slice(smokeAt);
    expect(hostingerSshResilienceViolations(swapped)).toEqual([
      'hostinger-deployment must open the SSH connection, then run the A1 probe, then the rsync',
    ]);
  });

  it('flags a deploy without its SSH steps at all', () => {
    const gone = lf.replace(
      '      - name: 🔌 Open one SSH connection to Hostinger (≤ 3 attempts, FC 108 T1.1)',
      '      - name: 🔌 Open SSH'
    );
    expect(hostingerSshResilienceViolations(gone)).toContain(
      'hostinger-deployment must open the SSH connection, then run the A1 probe, then the rsync'
    );
  });
});

describe('catalogFastTrackViolations (A08 s, FC 116 T2.1)', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const NOT_FAST = "needs.publish-mode.outputs.fast_track != 'true'";
  const ONLY_CATALOG =
    'publish-mode must run decideCatalogFastTrack.ts only for a catalog_only dispatch on main outside a maintenance window';
  /** Changes the text from one job on. */
  const inJob =
    (job: string, from: string | RegExp, to: string) => (w: string) => {
      const start = w.indexOf(`\n  ${job}:\n`);
      return w.slice(0, start) + w.slice(start).replace(from, to);
    };
  const condition = (job: string) => `the ${job} job must keep its condition: `;

  it('accepts the committed workflow', () => {
    expect(catalogFastTrackViolations(lf)).toEqual([]);
  });

  it.each([
    [
      'catalog_only on by default',
      inJob(
        'workflow_dispatch',
        /(catalog_only:\n.*\n.*\n\s+default: )false/,
        '$1true'
      ),
      'the catalog_only dispatch input must be a boolean that defaults to false',
    ],
    [
      'a publish-mode that may write',
      inJob('publish-mode', 'checks: read', 'checks: write'),
      'publish-mode must hold read permissions only',
    ],
    [
      'a publish-mode with one permission more',
      inJob(
        'publish-mode',
        'actions: read',
        'actions: read\n      packages: read'
      ),
      'publish-mode must hold read permissions only',
    ],
    [
      'a publish-mode that says nothing without a verdict',
      inJob('publish-mode', " || 'false' }}", ' }}'),
      'publish-mode must answer false without a verdict',
    ],
    [
      'a decision inside a maintenance window',
      inJob(
        'publish-mode',
        /(id: decide\n\s+if: .*) && inputs\.maintenance_window != true/,
        '$1'
      ),
      ONLY_CATALOG,
    ],
    [
      'a decision written by hand',
      inJob(
        'publish-mode',
        'run: bun scripts/decideCatalogFastTrack.ts',
        'run: echo "fast_track=true"'
      ),
      ONLY_CATALOG,
    ],
    [
      'SonarQube skipped on a push',
      inJob('sonar-scan', `if: ${NOT_FAST}`, "if: github.event_name != 'push'"),
      `the sonar-scan job must be skipped only by publish-mode: if: ${NOT_FAST}`,
    ],
    [
      'a certification skipped by anything else',
      inJob(
        'global-certification',
        `if: always() && ${NOT_FAST}`,
        'if: always() && inputs.catalog_only != true'
      ),
      condition('global-certification'),
    ],
    [
      'a deploy whose condition names no status, skipped with the certification',
      inJob('hostinger-deployment', '!cancelled() && ', ''),
      condition('hostinger-deployment'),
    ],
    [
      'a deploy that runs always',
      inJob('hostinger-deployment', '${{ !cancelled()', '${{ always()'),
      condition('hostinger-deployment'),
    ],
    [
      'a deploy that does not ask whether publish-mode passed',
      inJob(
        'hostinger-deployment',
        "needs.publish-mode.result == 'success' && ",
        ''
      ),
      condition('hostinger-deployment'),
    ],
    [
      'a measurement skipped with the certification',
      inJob('catalog-lighthouse', '!cancelled() && ', ''),
      condition('catalog-lighthouse'),
    ],
    [
      'an API release that does not wait for publish-mode',
      inJob('api-release', 'needs: [publish-mode, ', 'needs: ['),
      'the api-release job must wait for publish-mode',
    ],
    [
      'a site uploaded without its SEO check',
      inJob('site-build', 'run: bun scripts/verifySeoOut.ts out', 'run: true'),
      'site-build must run verifySeoOut.ts on out/ before it uploads the site',
    ],
    [
      'a measurement that may fail in silence',
      inJob(
        'catalog-lighthouse',
        '    runs-on:',
        '    continue-on-error: true\n    runs-on:'
      ),
      'catalog-lighthouse must measure the published site and never hide a failure',
    ],
    [
      'a measurement of the E2E fixture',
      inJob('catalog-lighthouse', ' --production-out out', ''),
      'catalog-lighthouse must measure the published site and never hide a failure',
    ],
  ])('flags %s', (_case, tamper, expected) => {
    const tampered = tamper(lf);
    expect(tampered).not.toBe(lf);
    const violations = catalogFastTrackViolations(tampered);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(expected);
  });

  it('flags a workflow without any of it', () => {
    const violations = catalogFastTrackViolations('jobs:\n  other: {}\n');
    expect(violations).toContain('the publish-mode job is missing');
    expect(violations.length).toBeGreaterThan(15);
    expect(catalogFastTrackViolations('jobs:\n  publish-mode: {}\n')).toContain(
      'publish-mode must hold read permissions only'
    );
  });
});

describe('httpdImageDigestViolations (A08 t, FC 121 T1.1)', () => {
  const lf = deploy.replace(/\r\n/g, '\n');
  const PIN = `httpd:2.4@sha256:${'1d8c9f08'.padEnd(64, '0')}`;
  const NO_V =
    'deploy.yml must declare HTTPD_IMAGE: httpd:2.4@sha256:<64 hex> in its top env';
  const breakV = (w: string) =>
    w.replace('  HTTPD_IMAGE: ', '  HTTPD_IMAGE_OLD: ');
  // R ⊥: one Apache server no longer takes the pinned variable.
  const breakR = (w: string) =>
    w.replace('"$HTTPD_IMAGE"             sh', '"$APACHE"             sh');
  const PULL =
    'for attempt in 1 2 3; do docker pull "$HTTPD_IMAGE" && break; [ "$attempt" -eq 3 ] && exit 1; sleep $((attempt * 5)); done';
  const NO_PULL =
    'must download "$HTTPD_IMAGE" in 3 attempts before it serves Apache';
  // P ⊥: one Apache server no longer downloads its image with its attempts.
  const breakP = (w: string) => w.replace(PULL, 'true');
  const looseElsewhere = new Map([
    [
      '.github/workflows/other.yml',
      'jobs:\n  a:\n    container:\n      image: httpd:2.4\n',
    ],
  ]);

  it('passes the real deploy.yml and the other workflows, httpd.conf and httpd-foreground included', () => {
    expect(lf).toContain('conf/httpd.conf && exec httpd-foreground');
    expect(httpdImageDigestViolations(lf, new Map())).toEqual([]);
  });

  // V R U → pinned: V the top env pin, R every Apache docker run on it, U no loose httpd: image.
  it.each([
    [true, true, true],
    [true, true, false],
    [true, false, true],
    [true, false, false],
    [false, true, true],
    [false, true, false],
    [false, false, true],
    [false, false, false],
  ])('V=%s R=%s U=%s', (v, r, u) => {
    let workflow = lf;
    if (!v) workflow = breakV(workflow);
    if (!r) workflow = breakR(workflow);
    const found = httpdImageDigestViolations(
      workflow,
      u ? new Map() : looseElsewhere
    );
    expect(found.length === 0).toBe(v && r && u);
    expect(found.includes(NO_V)).toBe(!v);
    expect(
      found.some((f) => f.endsWith('must serve Apache from "$HTTPD_IMAGE"'))
    ).toBe(!r);
    expect(found).toEqual(
      u
        ? expect.not.arrayContaining([expect.stringContaining('other.yml')])
        : expect.arrayContaining([
            '.github/workflows/other.yml names the image httpd:2.4 without its @sha256 digest',
          ])
    );
  });

  // FC 140 T1.1, D P R: D the pinned digest, P the download in 3 attempts, R the image it runs.
  it.each([
    [false, false, false],
    [false, false, true],
    [false, true, false],
    [false, true, true],
    [true, false, false],
    [true, false, true],
    [true, true, false],
    [true, true, true],
  ])('D=%s P=%s R=%s', (d, p, r) => {
    let workflow = lf;
    if (!d) workflow = breakV(workflow);
    if (!p) workflow = breakP(workflow);
    if (!r) workflow = breakR(workflow);
    const found = httpdImageDigestViolations(workflow, new Map());
    expect(found.length === 0).toBe(d && p && r);
    expect(found.includes(NO_V)).toBe(!d);
    expect(found.some((f) => f.endsWith(NO_PULL))).toBe(!p);
    expect(
      found.some((f) => f.endsWith('must serve Apache from "$HTTPD_IMAGE"'))
    ).toBe(!r);
  });

  it('the real deploy.yml downloads the image in its four Apache servers', () => {
    expect(lf.split(PULL)).toHaveLength(5);
    expect(lf.split('docker run -d --name yekora-httpd')).toHaveLength(5);
  });

  it.each([
    ['with no attempts', 'docker pull "$HTTPD_IMAGE"'],
    ['that hides the last failure', PULL.replace('exit 1', 'exit 0')],
    ['without end', PULL.replace('in 1 2 3', 'in $(seq 1 99)')],
    ['commented out', `# ${PULL}`],
  ])('refuses a download %s', (_case, line) => {
    expect(
      httpdImageDigestViolations(lf.replace(PULL, line), new Map())
    ).toEqual([expect.stringContaining(NO_PULL)]);
  });

  it('refuses a download after the server, and does not take a comment for the server', () => {
    const step = (...run: string[]) =>
      [
        `env:\n  HTTPD_IMAGE: ${PIN}`,
        'jobs:\n  e2e:\n    steps:\n      - name: Serve\n        run: |',
        ...run.map((line) => `          ${line}`),
        '',
      ].join('\n');
    const serve = 'docker run -d --name yekora-httpd "$HTTPD_IMAGE"';
    expect(httpdImageDigestViolations(step(serve, PULL), new Map())).toEqual([
      `the step «Serve» of e2e ${NO_PULL}`,
    ]);
    expect(
      httpdImageDigestViolations(step('# docker run', PULL, serve), new Map())
    ).toEqual([]);
  });

  it('refuses a top env with a short digest, a loose tag or no value', () => {
    for (const value of [
      'httpd:2.4@sha256:abc',
      'httpd:2.4',
      'httpd:2.5@sha256:' + '0'.repeat(64),
    ]) {
      const workflow = lf.replace(
        / {2}HTTPD_IMAGE: \S+/u,
        `  HTTPD_IMAGE: ${value}`
      );
      expect(httpdImageDigestViolations(workflow, new Map())).toContain(NO_V);
    }
    expect(httpdImageDigestViolations('jobs: {}\n', new Map())).toEqual([NO_V]);
  });

  it('refuses a job or a step that declares HTTPD_IMAGE again', () => {
    const shadowed = [
      `env:\n  HTTPD_IMAGE: ${PIN}`,
      'jobs:',
      '  e2e:',
      '    env:',
      '      HTTPD_IMAGE: httpd:2.4',
      '    steps:',
      '      - name: Serve',
      '        env:',
      `          HTTPD_IMAGE: ${PIN}`,
      '        run: docker run -d mariadb:11.8.9',
      '      - env:',
      `          HTTPD_IMAGE: ${PIN}`,
      '        run: echo',
      '',
    ].join('\n');
    expect(httpdImageDigestViolations(shadowed, new Map())).toEqual([
      'the e2e job must not declare HTTPD_IMAGE again',
      'the step «Serve» of e2e must not declare HTTPD_IMAGE again',
      'the step «(unnamed)» of e2e must not declare HTTPD_IMAGE again',
      'deploy.yml names the image httpd:2.4 without its @sha256 digest',
    ]);
  });

  it('catches a fifth Apache docker run on a loose tag, and leaves other containers alone', () => {
    const fifth = [
      `env:\n  HTTPD_IMAGE: ${PIN}`,
      'jobs:',
      '  extra:',
      '    steps:',
      '      - name: Fifth Apache',
      '        run: docker run -d --name yekora-httpd httpd:2.4',
      '      - name: Database',
      '        run: docker run -d mariadb:11.8.9',
      '      - name: Apache by its digest',
      `        run: docker run -d -v "$PWD/out:/usr/local/apache2/htdocs:ro" ${PIN}`,
      '',
    ].join('\n');
    expect(httpdImageDigestViolations(fifth, new Map())).toEqual([
      'the step «Fifth Apache» of extra must serve Apache from "$HTTPD_IMAGE"',
      `the step «Fifth Apache» of extra ${NO_PULL}`,
      'the step «Apache by its digest» of extra must serve Apache from "$HTTPD_IMAGE"',
      `the step «Apache by its digest» of extra ${NO_PULL}`,
      'deploy.yml names the image httpd:2.4 without its @sha256 digest',
    ]);
  });

  it('reads a workflow without jobs or steps', () => {
    expect(
      httpdImageDigestViolations(
        `env:\n  HTTPD_IMAGE: ${PIN}\njobs:\n  a: {}\n  b:\n`,
        new Map()
      )
    ).toEqual([]);
  });
});
