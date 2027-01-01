/**
 * The real state of the publication of the catalog (FC 116 T2.2 · T2.3 · T2.4), worked out by the
 * API from two sources: `audit_log`, which knows every change saved in the catalog, and GitHub
 * Actions, which knows what went online.
 *
 * A change is published when it was saved before the moment the published run's catalog was read
 * (`snapshotCapturedAt`, taken before MariaDB is read); in doubt it stays pending. Only brands,
 * properties, product types and products count: a photo uploaded and never put in a gallery changes nothing the
 * store shows, and the panel's own requests (`catalog`) are not changes.
 *
 * What GitHub answered is reused for 10 s. When GitHub cannot be asked the status is
 * `unavailable` with the changes since the last publication requested here; it never throws for
 * GitHub's sake (A04). Only codes and times leave this module, never a token or an error text.
 *
 * @module
 */
import {
  CATALOG_DATA_BRANCH,
  CATALOG_DATA_FILE,
} from '../../../../lib/catalog/snapshotEnvelope';
import type { PublishStatus } from '../../../../lib/catalog/adminTypes';
import {
  computePublishStatus,
  decidePublishRetryPending,
  DISPATCH_APPEARANCE_GRACE_MS,
  LAST_RETRIED_ATTEMPT,
  PUBLISH_STATUS_GITHUB_CACHE_MS,
  type PublishFacts,
  RETRY_DECISION_GRACE_MS,
  RETRYABLE_JOB_NAMES,
  SITE_DEPLOY_JOB,
} from '../../../../lib/catalog/publishStatusGate';
import type { Db } from './db';
import { github, type PublishPort } from './publish';

/** A run of a workflow, as far as the status reads it. */
interface WorkflowRun {
  id: number;
  event: string;
  status: string;
  conclusion: string | null;
  run_attempt: number;
  created_at: string;
  run_started_at: string;
  updated_at: string;
}

/** A job of a run. */
interface Job {
  name: string;
  conclusion: string | null;
  completed_at: string | null;
}

/** A run whose site went online, and the moment its catalog was read. */
interface PublishedRun {
  run: WorkflowRun;
  publishedAt: string;
  snapshotCut: string;
}

/** What GitHub knows, kept for a few seconds. */
interface GitHubFacts {
  latest: WorkflowRun;
  /** The latest run put the site online, even if a later check is running or failed. */
  latestDeployed: boolean;
  /** A job of the latest run failed. */
  latestFailedJob: boolean;
  /** The verdict of T1.2 on the latest run; only read when it ended without a deploy. */
  retry: ReturnType<typeof decidePublishRetryPending> | null;
  /** When the catalog of the latest run was read. */
  latestCut: string;
  /** The newest run that put the site online. */
  published: PublishedRun;
}

/** The last publication the console asked for. */
interface LastRequest {
  requested: string | null;
  captured: string | null;
}

/** What the reader needs. */
interface PublishStatusDeps {
  /** Reads `audit_log`. */
  db: Pick<Db, 'query'>;
  /** The way to GitHub, or null when it is not configured. */
  port: PublishPort | null;
  /** Clock. */
  now: () => Date;
  /** `fetch`, injectable for tests. */
  fetchImpl?: typeof fetch;
}

/** The latest run of deploy.yml, as the automatic publication judges it (FC 130 O4). */
interface LatestRun {
  /** How it stands; `publishing` also while GitHub may still list or retry it. */
  state: PublishFacts['run'];
  /** When GitHub created it; null when GitHub could not be asked. */
  createdAt: string | null;
  /** What started it; null when GitHub could not be asked. */
  event: string | null;
}

/** Reads the status, and forgets what GitHub said once a publication was asked for. */
export interface PublishStatusReader {
  /** The status right now. */
  read: () => Promise<PublishStatus>;
  /** The latest run right now, from the same ten-second memory. */
  latestRun: () => Promise<LatestRun>;
  /** Makes the next read ask GitHub again. */
  forget: () => void;
}

/** How many recent runs are looked through for the one that is online. */
const RUNS_READ = 10;

/** The conclusions of a job that did not pass. */
const FAILED = new Set(['failure', 'cancelled', 'timed_out']);

/** The events that may deploy. */
const DEPLOYING_EVENTS = new Set(['push', 'workflow_dispatch']);

/** The start of time: everything ever saved counts when no publication is known. */
const EPOCH = new Date(0).toISOString();

/** The later of two ISO-8601 instants; a missing one never wins. */
function later(a: string, b: string | null): string {
  return b !== null && Date.parse(b) > Date.parse(a) ? b : a;
}

/** A commit id as GitHub writes it. */
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/**
 * A commit id GitHub answered, checked and written again from the numbers it stands for, so no answer
 * can change where the next call goes (A10).
 */
function commitRef(sha: string): string {
  if (!COMMIT_SHA.test(sha)) throw new Error('GitHub answered no commit id');
  return [0, 8, 16, 24, 32]
    .map((from) => Number.parseInt(sha.slice(from, from + 8), 16))
    .map((part) => part.toString(16).padStart(8, '0'))
    .join('');
}

/** A moment GitHub answered, written again to the second as GitHub reads it; throws on any other text. */
const momentRef = (time: string): string =>
  new Date(Date.parse(time)).toISOString().replace('.000Z', 'Z');

/** The GitHub reads of the status, for one repository. */
function gitHubReader(
  port: PublishPort,
  { now, fetchImpl }: Pick<PublishStatusDeps, 'now' | 'fetchImpl'>
) {
  /** When the catalog of each commit of catalog-data was read; a commit never changes. */
  const cuts = new Map<string, string>();

  async function get(path: string, accept?: string): Promise<unknown> {
    const answer = await github(
      fetchImpl ?? fetch,
      await port.token(),
      `/repos/${port.repository}${path}`,
      accept === undefined ? {} : { accept }
    );
    if (answer.status !== 200) {
      throw new Error(`GitHub answered ${answer.status}`);
    }
    return answer.json();
  }

  async function runsOf(
    workflow: string,
    query: string
  ): Promise<WorkflowRun[]> {
    const { workflow_runs: runs } = (await get(
      `/actions/workflows/${workflow}/runs?${query}`
    )) as { workflow_runs: WorkflowRun[] };
    return runs;
  }

  async function jobsOf(run: WorkflowRun): Promise<Job[]> {
    const { jobs } = (await get(
      `/actions/runs/${Number(run.id)}/jobs?filter=latest&per_page=100`
    )) as { jobs: Job[] };
    return jobs;
  }

  /** The moment the catalog a run found on catalog-data was read: never later than its commit. */
  async function snapshotCut(run: WorkflowRun): Promise<string> {
    const [head] = (await get(
      `/commits?sha=${CATALOG_DATA_BRANCH}&until=${momentRef(run.created_at)}&per_page=1`
    )) as { sha: string; commit: { committer: { date: string } } }[];
    const ref = commitRef(head.sha);
    const known = cuts.get(ref);
    if (known !== undefined) return known;
    const { publishedAt } = (await get(
      `/contents/${CATALOG_DATA_FILE}?ref=${ref}`,
      'application/vnd.github.raw+json'
    )) as { publishedAt?: string };
    const { date } = head.commit.committer;
    const cut =
      publishedAt !== undefined && Date.parse(publishedAt) < Date.parse(date)
        ? publishedAt
        : date;
    cuts.set(ref, cut);
    return cut;
  }

  /** When the site of a run went online, or null while it did not. */
  const deployedAt = (jobs: readonly Job[]): string | null =>
    jobs.find(
      (job) => job.name === SITE_DEPLOY_JOB && job.conclusion === 'success'
    )?.completed_at ?? null;

  /** The newest of these runs that put the site online. */
  async function newestPublished(
    runs: readonly WorkflowRun[]
  ): Promise<PublishedRun> {
    if (runs.length === 0) throw new Error('no published run');
    const [run, ...older] = runs;
    const publishedAt = deployedAt(await jobsOf(run));
    if (publishedAt === null) return newestPublished(older);
    return { run, publishedAt, snapshotCut: await snapshotCut(run) };
  }

  /**
   * W: whether deploy-retry.yml may still re-run this attempt. Its answer only counts once it is
   * older than the cache: it ends a moment after it started the run again, and GitHub may still
   * list that run as failed.
   */
  async function retryWindowActive(run: WorkflowRun): Promise<boolean> {
    const runs = await runsOf('deploy-retry.yml', 'per_page=5');
    const answer = runs.find(
      (retry) => Date.parse(retry.created_at) >= Date.parse(run.run_started_at)
    );
    const age = (iso: string) => now().getTime() - Date.parse(iso);
    if (answer === undefined) {
      return age(run.updated_at) < RETRY_DECISION_GRACE_MS;
    }
    return (
      answer.status !== 'completed' ||
      age(answer.updated_at) < PUBLISH_STATUS_GITHUB_CACHE_MS
    );
  }

  /** T1.2 over a run that ended without a deploy; GitHub is asked for W only when it matters. */
  async function retryOf(run: WorkflowRun, jobs: readonly Job[]) {
    const failed = jobs.filter((job) => FAILED.has(job.conclusion ?? ''));
    const facts = {
      eligibleFailure: run.conclusion === 'failure',
      attemptsLeft: run.run_attempt <= LAST_RETRIED_ATTEMPT,
      onlyNetworkJobs:
        failed.length > 0 &&
        failed.every((job) => RETRYABLE_JOB_NAMES.has(job.name)),
    };
    return decidePublishRetryPending({
      ...facts,
      retryWindowActive:
        Object.values(facts).every(Boolean) && (await retryWindowActive(run)),
    });
  }

  return async function read(): Promise<GitHubFacts> {
    const runs = (
      await runsOf('deploy.yml', `branch=main&per_page=${RUNS_READ}`)
    ).filter((run) => DEPLOYING_EVENTS.has(run.event));
    if (runs.length === 0) throw new Error('no run of deploy.yml');
    const [latest, ...older] = runs;
    const jobs = await jobsOf(latest);
    const online = deployedAt(jobs);
    const latestDeployed = online !== null;
    const latestCut = await snapshotCut(latest);
    return {
      latest,
      latestDeployed,
      latestFailedJob: jobs.some((job) => FAILED.has(job.conclusion ?? '')),
      retry:
        latest.status === 'completed' && !latestDeployed
          ? await retryOf(latest, jobs)
          : null,
      latestCut,
      published:
        online === null
          ? await newestPublished(older)
          : { run: latest, publishedAt: online, snapshotCut: latestCut },
    };
  };
}

/** The last publication requested from the console. */
async function lastRequest(
  db: PublishStatusDeps['db']
): Promise<LastRequest | null> {
  const [row] = await db.query<LastRequest>(
    "SELECT JSON_VALUE(after_state, '$.requestedAt') AS requested, JSON_VALUE(after_state, '$.snapshotCapturedAt') AS captured FROM audit_log WHERE entity_type = 'publish' ORDER BY id DESC LIMIT 1"
  );
  return row ?? null;
}

/**
 * The newest moment a requested publication read the catalog, among those a run created at
 * `createdAt` already found. An entry from before FC 116 has no `snapshotCapturedAt` and counts by
 * its request; one that could not write the snapshot holds it as null and proves nothing.
 */
async function auditCut(
  db: PublishStatusDeps['db'],
  createdAt: string
): Promise<string | null> {
  const [row] = await db.query<{ captured: string | null }>(
    "SELECT MAX(captured) AS captured FROM (SELECT CASE WHEN JSON_EXISTS(after_state, '$.snapshotCapturedAt') THEN JSON_VALUE(after_state, '$.snapshotCapturedAt') ELSE JSON_VALUE(after_state, '$.requestedAt') END AS captured FROM audit_log WHERE entity_type = 'publish') AS requests WHERE captured <= ?",
    [createdAt]
  );
  return row?.captured ?? null;
}

/**
 * The changes of the catalog saved since a moment. `created_at` holds whole seconds in the
 * database's own zone: it is brought to UTC, and the moment is cut to its second, so a change
 * saved in that same second stays pending.
 *
 * FC 132 T1.1: a product retired before and after its change is left out, since the store shows
 * nothing of it. MariaDB reads a JSON boolean as '1' or '0'; an entry that does not say whether the
 * product is active still counts.
 */
async function changesSince(
  db: PublishStatusDeps['db'],
  cut: string
): Promise<Pick<PublishFacts, 'pendingCount' | 'oldestPendingAt'>> {
  const since = new Date(Math.floor(Date.parse(cut) / 1000) * 1000);
  const [row] = await db.query<{
    pending_count: number;
    oldest_pending_at: string | null;
  }>(
    "SELECT COUNT(*) AS pending_count, DATE_FORMAT(MIN(saved_at), '%Y-%m-%dT%H:%i:%sZ') AS oldest_pending_at FROM (SELECT TIMESTAMPADD(SECOND, TIMESTAMPDIFF(SECOND, CURRENT_TIMESTAMP, UTC_TIMESTAMP), created_at) AS saved_at FROM audit_log WHERE entity_type IN ('brands', 'facet_groups', 'facet_values', 'product_types', 'product_families') OR (entity_type = 'products' AND (JSON_VALUE(before_state, '$.isActive') = '1' OR JSON_VALUE(after_state, '$.isActive') IS NULL OR JSON_VALUE(after_state, '$.isActive') <> '0'))) AS changes WHERE saved_at >= ?",
    [since]
  );
  return {
    pendingCount: Number(row.pending_count),
    oldestPendingAt: row.oldest_pending_at,
  };
}

/** Whether a publication was just asked for and GitHub does not list its run yet. */
function awaitingItsRun(
  asked: LastRequest | null,
  latest: WorkflowRun,
  now: Date
): asked is LastRequest & { requested: string } {
  if (asked?.requested == null) return false;
  const age = now.getTime() - Date.parse(asked.requested);
  const from = Date.parse(asked.captured ?? asked.requested);
  // A run's time has whole seconds: one created in the second of the request is its run.
  return (
    age < DISPATCH_APPEARANCE_GRACE_MS &&
    Date.parse(latest.created_at) < Math.floor(from / 1000) * 1000
  );
}

/** How the latest run stands. */
function runStateOf(
  facts: GitHubFacts
): Exclude<PublishFacts['run'], 'unavailable'> {
  if (facts.latestDeployed) return 'published';
  if (facts.latest.status !== 'completed') return 'publishing';
  return facts.retry === 'PUBLISH_RETRY_IN_PROGRESS' ? 'publishing' : 'failed';
}

/** The status when GitHub cannot be asked: the changes since the last request, conservatively. */
async function withoutGitHub(
  { db, now }: PublishStatusDeps,
  failureReason: PublishFacts['failureReason']
): Promise<PublishStatus> {
  const asked = await lastRequest(db);
  return computePublishStatus(
    {
      run: 'unavailable',
      dispatched: false,
      ...(await changesSince(db, asked?.captured ?? asked?.requested ?? EPOCH)),
      lastPublishedAt: null,
      activeStartedAt: null,
      lastFailureAt: null,
      failureReason,
      postPublishWarning: false,
    },
    now()
  );
}

/** The status from both sources. */
async function withGitHub(
  { db, now }: PublishStatusDeps,
  facts: GitHubFacts
): Promise<PublishStatus> {
  const { latest, published } = facts;
  const asked = await lastRequest(db);
  const waiting = awaitingItsRun(asked, latest, now());
  const run = waiting ? 'publishing' : runStateOf(facts);
  const base =
    run === 'publishing'
      ? { createdAt: latest.created_at, cut: facts.latestCut }
      : { createdAt: published.run.created_at, cut: published.snapshotCut };
  const cut = waiting
    ? (asked.captured ?? asked.requested)
    : later(base.cut, await auditCut(db, base.createdAt));
  return computePublishStatus(
    {
      run,
      dispatched: latest.event === 'workflow_dispatch',
      ...(await changesSince(db, cut)),
      lastPublishedAt: published.publishedAt,
      activeStartedAt: waiting ? asked.requested : latest.created_at,
      lastFailureAt: latest.updated_at,
      failureReason:
        facts.retry === 'PUBLISH_RETRY_IN_PROGRESS' ? null : facts.retry,
      postPublishWarning: facts.latestDeployed && facts.latestFailedJob,
    },
    now()
  );
}

/**
 * Builds the reader of the status.
 *
 * @param deps - `audit_log`, the way to GitHub and the clock.
 * @returns The reader, with its own ten-second memory of GitHub.
 */
export function createPublishStatus(
  deps: PublishStatusDeps
): PublishStatusReader {
  const { port, now } = deps;
  const readGitHub = port === null ? null : gitHubReader(port, deps);
  let kept: { at: number; facts: Promise<GitHubFacts | null> } | null = null;

  /** GitHub's facts, or null when it cannot be asked; the same answer for ten seconds. */
  function facts(read: () => Promise<GitHubFacts>) {
    const at = now().getTime();
    if (kept === null || at - kept.at >= PUBLISH_STATUS_GITHUB_CACHE_MS) {
      kept = { at, facts: read().catch(() => null) };
    }
    return kept.facts;
  }

  return {
    async read() {
      if (readGitHub === null) return withoutGitHub(deps, null);
      const known = await facts(readGitHub);
      return known === null
        ? withoutGitHub(deps, 'github_unreachable')
        : withGitHub(deps, known);
    },
    async latestRun() {
      const known = readGitHub === null ? null : await facts(readGitHub);
      if (known === null) {
        return { state: 'unavailable', createdAt: null, event: null };
      }
      const { latest } = known;
      const waiting = awaitingItsRun(await lastRequest(deps.db), latest, now());
      return {
        state: waiting ? 'publishing' : runStateOf(known),
        createdAt: latest.created_at,
        event: latest.event,
      };
    },
    forget() {
      kept = null;
    },
  };
}
