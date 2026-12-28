/**
 * A08 · Pipeline integrity (FC 001).
 *   a) deploy.yml is the only CI workflow: sonar.yml and l-verify.yml must not exist.
 *   b) Critical actions in deploy.yml (checkout, setup-bun, sonarqube, trufflehog) are pinned by full SHA.
 *   c) bun.lock exists and matches package.json (`bun install --frozen-lockfile --dry-run`).
 *   d) FC 008 · R1 / T1.2: db-migrations.yml is triggered by workflow_dispatch only, runs in
 *      production-db, checks the actor and pins every action (scripts/lib/workflowGuards.ts).
 *   e) FC 008 · R1: no workflow other than db-migrations.yml and sandbox-purge.yml mentions
 *      self-hosted.
 *   f) FC 009 · K-13: the apiv1 smoke test and the catalog read of deploy.yml are always on.
 *      FC 025: one job per layer (Frontend without apps/api, Backend, Database on MariaDB
 *      11.8.9), none switched off, and global-certification waits for all of them.
 *   g) FC 016 · K-32: dependency-audit-cron.yml runs the audit gate daily on ubuntu-24.04 with
 *      pinned actions, and dependabot.yml keeps Archon's policy (bun, no majors, two groups).
 *   h) FC 026: one job per piece of work with its commands, eight E2E shards, no wait-on (in
 *      deploy.yml or package.json), and service workers blocked in every E2E suite but the PWA's.
 *   i) Every workflow and dependabot.yml is valid YAML with unique keys; GitHub refuses the
 *      whole file otherwise, and the text rules above cannot see it.
 *   j) FC 037: dependabot-automerge.yml auto-merges Dependabot patches only, behind the Global
 *      Certification check, with SECURITY_AUTOFIX_TOKEN; minor and major wait for Ω.
 *   k) FC 039: no E2E suite waits for networkidle, and every wait for the released API demands
 *      this commit with status ok and its database connected (FC 104 T2.1: in waitForApi.ts,
 *      with its backoff, its diagnosis and the network marker; deploy.yml without actions: write).
 *   l) FC 043 T2.4: the catalog console of the account area is a lazy chunk (next/dynamic with
 *      ssr: false), never imported statically, so buyers do not download it with /cuenta/.
 *   m) FC 090: deploy.yml runs the restore drill in database-validation and ships the hourly
 *      backup with the API; backup-rpo-check.yml decides T1.2 every hour on ubuntu-24.04 with
 *      pinned actions and its own read-only key.
 *   n) FC 091: deploy.yml runs the seo-lighthouse job (T1.1 on out/, Lighthouse on a phone, median of
 *      three) and catalog-freshness.yml compares the live catalog with the published one every
 *      hour at :45 on ubuntu-24.04, from main, with pinned actions.
 *   o) FC 098: sandbox-purge.yml is dispatched by the owner, shares the group of the migrations,
 *      deletes only the approved batch after a verified backup and prints no order number.
 *   p) FC 104 F1: deploy-retry.yml re-runs a deploy only from a completed run, on ubuntu-24.04
 *      with pinned actions, actions: write and contents: read only, run_attempt <= 2 and
 *      decideDeployRetry.ts; the job it re-runs (FC 107 F2: api-release only) is a name of
 *      deploy.yml; the origin's address comes only from the APIV1_ORIGIN_IP secret, in that job,
 *      never written into --resolve, and no curl skips the TLS check.
 *   q) FC 107 F1: deploy.yml holds no contents: write; API_RELEASE_DEPLOY_KEY reaches only the
 *      publish step of api-release, mode 600, to github.com with its host key pinned, and a step
 *      that always runs removes it; no other job or workflow names it. F2: catalog-data is read
 *      only through scripts/fetchCatalogSnapshot.ts (no trigger, checkout or git read), the site
 *      build and the deploy never reach apiv1.yekora.mx, the API never names the required check,
 *      and api-release keeps its external smoke (C3).
 *   r) FC 108: hostinger-deployment reaches Hostinger over one SSH master connection, opened at
 *      most three times with every exit code caught under bash -e and the marker left only for a
 *      network failure before the rsync; the A1 probe runs over the live master and fails closed;
 *      a step that always runs closes the master and removes the key.
 *   s) FC 116: deploy.yml publishes the catalog alone only when publish-mode (read only, false
 *      without a verdict) finds this commit certified and its API released; a push, a pull request
 *      or a maintenance window runs every test; the deploy and the check after it name
 *      !cancelled(), never always(), and ask for each need by name.
 *   t) FC 121: the Apache of the E2E and Lighthouse servers is HTTPD_IMAGE, declared once in the
 *      top env of deploy.yml as httpd:2.4 pinned by digest and never declared again by a job or a
 *      step; every docker run of Apache takes it, and no workflow names a loose httpd: image.
 *      FC 140: the step downloads it first, in 3 attempts, and fails after the third.
 *   u) FC 138: every `gh label` and `gh issue` of a workflow knows its repository (an earlier checkout
 *      of its job, GH_REPO or --repo), and dependabot-automerge.yml never checks out the code.
 * CLI: `bun scripts/checkPipelineIntegrity.ts` — exit 0 = intact · exit 1 = tampered or unpinned.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  apiReleaseDeployKeyViolations,
  catalogDataIsolationViolations,
  catalogFastTrackViolations,
  hostingerSshResilienceViolations,
  httpdImageDigestViolations,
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
  networkIdleViolations,
  sandboxPurgeWorkflowViolations,
  deployRetryWorkflowViolations,
  originSecretViolations,
  serviceWorkerViolations,
  waitForApiViolations,
  yamlSyntaxViolations,
} from './lib/workflowGuards';
import { RETRYABLE_JOBS } from './lib/deployRetryGate';

/** GitHub login of GrayMan (Ω), the only actor allowed to migrate production. */
const OWNER = 'felipemiramontesr';
const MIGRATIONS_WORKFLOW = 'db-migrations.yml';
const PURGE_WORKFLOW = 'sandbox-purge.yml';
/** The only workflows that may reach the database runner (R1). */
const SELF_HOSTED_WORKFLOWS = [MIGRATIONS_WORKFLOW, PURGE_WORKFLOW];

const root = process.cwd();
const workflowsDir = join(root, '.github', 'workflows');
const failures: string[] = [];

for (const legacy of ['sonar.yml', 'l-verify.yml']) {
  if (existsSync(join(workflowsDir, legacy))) {
    failures.push(
      `a) legacy workflow .github/workflows/${legacy} still exists`
    );
  }
}

const deployPath = join(workflowsDir, 'deploy.yml');
if (existsSync(deployPath)) {
  const usesLines = readFileSync(deployPath, 'utf8')
    .split(/\r?\n/)
    .map((line) => /^(?:- )?uses: *(\S+)/.exec(line.trim())?.[1])
    .filter((uses): uses is string => uses !== undefined);
  const critical = [
    'actions/checkout',
    'oven-sh/setup-bun',
    'SonarSource/',
    'trufflesecurity/trufflehog',
  ];
  for (const uses of usesLines) {
    if (!critical.some((prefix) => uses.startsWith(prefix))) continue;
    if (!/@[0-9a-f]{40}$/.test(uses))
      failures.push(`b) ${uses} is not pinned by full commit SHA`);
  }
  for (const prefix of critical) {
    if (!usesLines.some((uses) => uses.startsWith(prefix))) {
      failures.push(`b) deploy.yml does not use ${prefix}`);
    }
  }
  for (const violation of deployWorkflowViolations(
    readFileSync(deployPath, 'utf8')
  )) {
    failures.push(`f) deploy.yml: ${violation}`);
  }
  for (const violation of waitForApiViolations(
    readFileSync(join(root, 'scripts', 'waitForApi.ts'), 'utf8')
  )) {
    failures.push(`k) ${violation}`);
  }
} else {
  failures.push('b) .github/workflows/deploy.yml is missing');
}

const migrationsPath = join(workflowsDir, MIGRATIONS_WORKFLOW);
if (existsSync(migrationsPath)) {
  for (const violation of migrationsWorkflowViolations(
    readFileSync(migrationsPath, 'utf8'),
    OWNER
  )) {
    failures.push(`d) ${MIGRATIONS_WORKFLOW}: ${violation}`);
  }
}
for (const path of [
  ...readdirSync(workflowsDir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => join('.github', 'workflows', name)),
  join('.github', 'dependabot.yml'),
]) {
  if (!existsSync(join(root, path))) continue;
  for (const violation of yamlSyntaxViolations(
    readFileSync(join(root, path), 'utf8')
  )) {
    failures.push(`i) ${path}: ${violation}`);
  }
}

for (const name of readdirSync(workflowsDir)) {
  if (SELF_HOSTED_WORKFLOWS.includes(name) || !/\.ya?ml$/.test(name)) continue;
  if (mentionsSelfHosted(readFileSync(join(workflowsDir, name), 'utf8'))) {
    failures.push(
      `e) ${name} targets a self-hosted runner (only ${SELF_HOSTED_WORKFLOWS.join(' and ')} may)`
    );
  }
}

const purgePath = join(workflowsDir, PURGE_WORKFLOW);
if (existsSync(purgePath)) {
  for (const violation of sandboxPurgeWorkflowViolations(
    readFileSync(purgePath, 'utf8'),
    OWNER
  )) {
    failures.push(`o) ${PURGE_WORKFLOW}: ${violation}`);
  }
} else {
  failures.push(`o) .github/workflows/${PURGE_WORKFLOW} is missing`);
}

const auditCronPath = join(workflowsDir, 'dependency-audit-cron.yml');
if (existsSync(auditCronPath)) {
  for (const violation of auditCronViolations(
    readFileSync(auditCronPath, 'utf8')
  )) {
    failures.push(`g) dependency-audit-cron.yml: ${violation}`);
  }
} else {
  failures.push('g) .github/workflows/dependency-audit-cron.yml is missing');
}
const rpoCheckPath = join(workflowsDir, 'backup-rpo-check.yml');
if (existsSync(rpoCheckPath)) {
  for (const violation of backupRpoCheckViolations(
    readFileSync(rpoCheckPath, 'utf8')
  )) {
    failures.push(`m) backup-rpo-check.yml: ${violation}`);
  }
} else {
  failures.push('m) .github/workflows/backup-rpo-check.yml is missing');
}
const freshnessPath = join(workflowsDir, 'catalog-freshness.yml');
if (existsSync(freshnessPath)) {
  for (const violation of catalogFreshnessViolations(
    readFileSync(freshnessPath, 'utf8')
  )) {
    failures.push(`n) catalog-freshness.yml: ${violation}`);
  }
} else {
  failures.push('n) .github/workflows/catalog-freshness.yml is missing');
}
const automergePath = join(workflowsDir, 'dependabot-automerge.yml');
if (existsSync(automergePath)) {
  for (const violation of dependabotAutomergeViolations(
    readFileSync(automergePath, 'utf8')
  )) {
    failures.push(`j) dependabot-automerge.yml: ${violation}`);
  }
} else {
  failures.push('j) .github/workflows/dependabot-automerge.yml is missing');
}
const dependabotPath = join(root, '.github', 'dependabot.yml');
if (existsSync(dependabotPath)) {
  for (const violation of dependabotViolations(
    readFileSync(dependabotPath, 'utf8')
  )) {
    failures.push(`g) dependabot.yml: ${violation}`);
  }
} else {
  failures.push('g) .github/dependabot.yml is missing');
}

if (existsSync(join(root, 'bun.lock'))) {
  // process.execPath is the bun binary running this script: no lookup through PATH.
  const frozen = spawnSync(
    process.execPath,
    ['install', '--frozen-lockfile', '--dry-run'],
    {
      encoding: 'utf8',
    }
  );
  if (frozen.status !== 0)
    failures.push('c) bun.lock is out of sync with package.json');
} else {
  failures.push('c) bun.lock is missing');
}

for (const violation of dependencyViolations(
  readFileSync(join(root, 'package.json'), 'utf8')
)) {
  failures.push(`h) ${violation}`);
}

/** Every .ts/.tsx file under e2e/, by repository path. */
function e2eFiles(dir: string): [string, string][] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(
    (entry): [string, string][] => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return e2eFiles(path);
      return /\.tsx?$/.test(entry.name)
        ? [[path, readFileSync(join(root, path), 'utf8')]]
        : [];
    }
  );
}
const playwrightFiles = new Map([
  ...e2eFiles('e2e'),
  ...['playwright.local.config.ts', 'playwright.stack.config.ts'].map(
    (path): [string, string] => [path, readFileSync(join(root, path), 'utf8')]
  ),
]);
for (const violation of serviceWorkerViolations(playwrightFiles)) {
  failures.push(`h) ${violation}`);
}
for (const violation of networkIdleViolations(playwrightFiles)) {
  failures.push(`k) ${violation}`);
}

/** Every code file (not a test) under a folder, by repository path. */
function codeFiles(dir: string): [string, string][] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(
    (entry): [string, string][] => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return codeFiles(path);
      return /\.(?:ts|tsx|mjs|yml)$/.test(entry.name) &&
        !/\.(?:test|spec)\.tsx?$/.test(entry.name)
        ? [[path, readFileSync(join(root, path), 'utf8')]]
        : [];
    }
  );
}
const retryPath = join(workflowsDir, 'deploy-retry.yml');
if (existsSync(retryPath) && existsSync(deployPath)) {
  const deployText = readFileSync(deployPath, 'utf8');
  for (const violation of deployRetryWorkflowViolations(
    readFileSync(retryPath, 'utf8'),
    deployText,
    [...RETRYABLE_JOBS.keys()]
  )) {
    failures.push(`p) deploy-retry.yml: ${violation}`);
  }
  for (const violation of originSecretViolations(
    deployText,
    new Map(['.github/workflows', 'scripts', 'lib'].flatMap(codeFiles))
  )) {
    failures.push(`p) ${violation}`);
  }
} else {
  failures.push('p) .github/workflows/deploy-retry.yml is missing (FC 104)');
}

// FC 107 F1 (A08 q): the deploy key stays in the publish step of api-release.
if (existsSync(deployPath)) {
  const others = new Map(
    codeFiles('.github/workflows').filter(
      ([path]) => path !== '.github/workflows/deploy.yml'
    )
  );
  for (const violation of apiReleaseDeployKeyViolations(
    readFileSync(deployPath, 'utf8'),
    others
  )) {
    failures.push(`q) ${violation}`);
  }
  // FC 107 F2 (A08 q): catalog-data is read only through fetchCatalogSnapshot.ts, the site build
  // and the deploy never reach apiv1.yekora.mx, and the API never names the required check.
  for (const violation of catalogDataIsolationViolations(
    readFileSync(deployPath, 'utf8'),
    others,
    new Map(codeFiles('apps/api/src'))
  )) {
    failures.push(`q) ${violation}`);
  }
  // FC 108 (A08 r): one SSH master to Hostinger, a bounded retry and an A1 probe that fails closed.
  for (const violation of hostingerSshResilienceViolations(
    readFileSync(deployPath, 'utf8')
  )) {
    failures.push(`r) ${violation}`);
  }
  // FC 116 (A08 s): the fast lane of the catalog skips tests only on a certified commit.
  for (const violation of catalogFastTrackViolations(
    readFileSync(deployPath, 'utf8')
  )) {
    failures.push(`s) ${violation}`);
  }
  // FC 121 (A08 t): one Apache image, pinned by digest, for every server of the tests.
  for (const violation of httpdImageDigestViolations(
    readFileSync(deployPath, 'utf8'),
    others
  )) {
    failures.push(`t) ${violation}`);
  }
}

// FC 138 (A08 u): a gh command with no repository fails and takes its whole job with it.
for (const name of readdirSync(workflowsDir)) {
  if (!/\.ya?ml$/.test(name)) continue;
  for (const violation of ghRepoContextViolations(
    readFileSync(join(workflowsDir, name), 'utf8')
  )) {
    failures.push(`u) ${name}: ${violation}`);
  }
}

const accountApp = 'components/account/AccountApp.tsx';
for (const violation of lazyAdminChunkViolations(
  accountApp,
  readFileSync(join(root, accountApp), 'utf8'),
  './catalog/CatalogConsole'
)) {
  failures.push(`l) ${violation}`);
}

if (failures.length > 0) {
  console.error('[FAIL] A08 pipeline integrity:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(
  '[OK] A08 pipeline integrity: valid YAML with unique keys, no legacy workflow, pinned actions, one CI job per layer, eight E2E shards, no wait-on, service workers blocked but in the PWA suite, lockfile in sync, migrations and sandbox purge workflows manual-only and the only ones on self-hosted, daily dependency audit, Dependabot policy and patch-only auto-merge in place, E2E without networkidle, API waits on a healthy database, catalog console loaded on demand, restore drill in the CI and hourly RPO check in place, network-only deploy retry, the origin road from its secret, the deploy key confined to the api-release publish, catalog-data read only with its provenance and one SSH road to Hostinger that retries only the network and proves A1 over a live connection, a catalog-only fast lane that skips tests only on a certified commit, one Apache image for the test servers, pinned by digest and downloaded in 3 attempts, and a known repository for every gh label and gh issue.'
);
