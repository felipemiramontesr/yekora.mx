/**
 * The automatic publication of the catalog (FC 130, K-135): new products, photos and texts reach
 * the store without anyone pressing «Publicar cambios», which stays and never waits for this.
 *
 * Every process of the API shares one row of MariaDB (`catalog_auto_publish_state`, migration
 * 041). An edit marks it; a sweep every 30 seconds sends the batch after 2 minutes without edits,
 * and the half-hourly sweep keeps the structured data (offers, availability, reviews) up to date.
 *
 * One publication, in order: take the lease under `FOR UPDATE` and commit, so no lock is held while
 * GitHub answers; settle what became of the last publication, since a run GitHub took may still
 * fail (O4); read the catalog; and send it only when T1.1 holds. Whatever stops it gives back its
 * own lease and nothing else (O1). A lease lost to a dead process ends by itself in 3 minutes.
 *
 * Nothing here throws: with GitHub or MariaDB down the API keeps serving and the next sweep tries
 * again (A04). Only codes leave this module, never a token or the text of an error (A05).
 *
 * @module
 */
import { recordAudit } from './audit';
import {
  afterFailure,
  AUTO_PUBLISH_POLL_MS,
  cooledDown,
  decideAutoPublish,
  decideEditorialBatch,
  decideFailureRetry,
  editorialWindowElapsed,
  failuresExhausted,
  type FailureState,
  HASHLESS_RETRY_BACKOFF_MS,
  IN_FLIGHT_LEASE_MS,
} from './autoPublishGates';
import type { CatalogSync } from './catalogSnapshot';
import type { Db, Transactional } from './db';
import { dispatchDeploy } from './publish';
import type { PublishStatusReader } from './publishStatus';

/** The row of `catalog_auto_publish_state`. */
interface StateRow {
  pending_since: Date | null;
  last_edit_at: Date | null;
  last_dispatched_hash: string | null;
  last_dispatched_at: Date | null;
  in_flight_until: Date | null;
  failed_hash: string | null;
  failure_count: number;
  next_retry_at: Date | null;
}

/** What set the publication off. */
type Trigger = 'editorial' | 'periodic';

/** How one attempt ended, as the log keeps it. */
type AutoPublishOutcome =
  /** GitHub queued the run. */
  | 'AUTO_PUBLISH_DISPATCH'
  /** Another process is publishing. */
  | 'SKIP_LEASE_HELD'
  /** The last publication is not 10 minutes old. */
  | 'SKIP_COOLDOWN'
  /** GitHub has a run under way. */
  | 'SKIP_RUN_ACTIVE'
  /** GitHub could not be asked. */
  | 'SKIP_GITHUB_UNAVAILABLE'
  /** The catalog could not be read, or not even assembled. */
  | 'SKIP_SNAPSHOT_FAILED'
  /** The store already shows this catalog, or it is on its way. */
  | 'SKIP_UNCHANGED'
  /** T1.4 stopped it: this catalog failed and waits, or used up its attempts. */
  | 'SKIP_FAILURE_GUARD'
  /** GitHub took neither the catalog nor the run: one more failure of this catalog. */
  | 'FAILED_DISPATCH'
  /** MariaDB did not answer. */
  | 'SKIP_STATE_UNAVAILABLE';

/** A publication the button sent. */
interface ManualDispatch {
  /** When its catalog was read; null when it carried none. */
  snapshotCapturedAt: Date | null;
  /** The catalog it carried, if known. */
  catalogSha256: string | null;
  /** Taken before GitHub was asked, so its run is never older. */
  dispatchedAt: Date;
}

/** What the publication needs. */
interface AutoPublishDeps {
  /** The shared row and the trail. */
  db: Db & Transactional;
  /** The App's token, the repository and the catalog. */
  sync: Pick<CatalogSync, 'token' | 'repository' | 'syncSnapshot'>;
  /** What became of the latest run; the same reader the console uses. */
  status: Pick<PublishStatusReader, 'latestRun' | 'forget'>;
  /** Clock. */
  now: () => Date;
  /** `fetch`, injectable for tests. */
  fetchImpl?: typeof fetch;
}

/** The automatic publication, as the routes and the start-up use it. */
export interface AutoPublish {
  /** Notes an edit of the catalog. */
  markEditorialPending: () => Promise<void>;
  /** Notes the catalog the store already shows, the first time ever only. */
  seedSynchronizedHash: (catalogSha256: string) => Promise<void>;
  /** Sends the editorial batch when it is ready; null when there was nothing to try. */
  tickEditorial: () => Promise<AutoPublishOutcome | null>;
  /** Tries one publication. */
  tryAutoPublish: (trigger: Trigger) => Promise<AutoPublishOutcome>;
  /** Notes a publication of the button, which starts the count of failures again. */
  recordManualDispatch: (dispatch: ManualDispatch) => Promise<void>;
  /** Starts the 30-second sweep; reports an outcome when it changes. Returns how to stop it. */
  start: (report: (outcome: AutoPublishOutcome) => void) => () => void;
}

/** The failures the row holds. */
const failuresOf = (row: StateRow): FailureState => ({
  failedHash: row.failed_hash,
  failureCount: Number(row.failure_count),
  nextRetryAt: row.next_retry_at,
});

/** The later of two moments; a missing one never wins. */
const later = (a: Date | null, b: Date) => (a !== null && a > b ? a : b);

/**
 * Builds the automatic publication.
 *
 * @param deps - Database, the App's link to GitHub, the reader of the runs and the clock.
 * @returns Its entry points; none of them throws.
 */
export function createAutoPublish(deps: AutoPublishDeps): AutoPublish {
  const { db, sync, status, now } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;

  /** Takes the lease, or says why it cannot (T1.1 C and I, the part this database knows). */
  function acquire() {
    return db.transaction(async (tx) => {
      const [row] = await tx.query<StateRow>(
        'SELECT pending_since, last_edit_at, last_dispatched_hash, last_dispatched_at, in_flight_until, failed_hash, failure_count, next_retry_at FROM catalog_auto_publish_state WHERE id = 1 FOR UPDATE'
      );
      const at = now();
      if (row.in_flight_until !== null && row.in_flight_until > at) {
        return 'SKIP_LEASE_HELD' as const;
      }
      if (!cooledDown(row.last_dispatched_at, at)) {
        return 'SKIP_COOLDOWN' as const;
      }
      const lease = new Date(at.getTime() + IN_FLIGHT_LEASE_MS);
      await tx.query(
        'UPDATE catalog_auto_publish_state SET in_flight_until = ? WHERE id = 1',
        [lease]
      );
      return { row, lease };
    });
  }

  /** Gives the lease back and waits 10 minutes, for a failure without a catalog (O3). */
  const releaseWaiting = (row: StateRow, lease: Date) =>
    db.query(
      'UPDATE catalog_auto_publish_state SET next_retry_at = ?, in_flight_until = NULL WHERE id = 1 AND in_flight_until = ?',
      [
        later(
          row.next_retry_at,
          new Date(now().getTime() + HASHLESS_RETRY_BACKOFF_MS)
        ),
        lease,
      ]
    );

  /** Gives the lease back and forgets the batch, unless an edit came after the catalog was read (O2). */
  const releaseSettled = (capturedAt: Date, lease: Date) =>
    db.query(
      'UPDATE catalog_auto_publish_state SET pending_since = CASE WHEN last_edit_at IS NULL OR last_edit_at < ? THEN NULL ELSE pending_since END, in_flight_until = NULL WHERE id = 1 AND in_flight_until = ?',
      [capturedAt, lease]
    );

  /** Gives the lease back and nothing else. */
  const release = (lease: Date) =>
    db.query(
      'UPDATE catalog_auto_publish_state SET in_flight_until = NULL WHERE id = 1 AND in_flight_until = ?',
      [lease]
    );

  /**
   * O4, O5: what became of the last publication sent. A run that failed counts once against its
   * catalog, which may then be sent again; a run that went online clears the count.
   *
   * @returns The row as it stands afterwards.
   */
  async function reconcile(
    row: StateRow,
    lease: Date,
    run: Awaited<ReturnType<PublishStatusReader['latestRun']>>
  ): Promise<StateRow> {
    const { last_dispatched_hash: sent, last_dispatched_at: sentAt } = row;
    if (sent === null || sentAt === null || run.createdAt === null) return row;
    // A run's time has whole seconds: one created in the second it was sent is its run.
    const sameRun =
      Date.parse(run.createdAt) >= Math.floor(sentAt.getTime() / 1000) * 1000;
    if (!sameRun) return row;
    if (run.state === 'failed' && run.event === 'workflow_dispatch') {
      const failure = afterFailure(failuresOf(row), sent, now());
      await db.query(
        'UPDATE catalog_auto_publish_state SET failed_hash = ?, failure_count = ?, next_retry_at = ?, last_dispatched_hash = NULL WHERE id = 1 AND in_flight_until = ? AND last_dispatched_hash = ?',
        [
          failure.failedHash,
          failure.failureCount,
          failure.nextRetryAt,
          lease,
          sent,
        ]
      );
      return {
        ...row,
        last_dispatched_hash: null,
        failed_hash: failure.failedHash,
        failure_count: failure.failureCount,
        next_retry_at: failure.nextRetryAt,
      };
    }
    if (run.state === 'published' && row.failed_hash === sent) {
      await db.query(
        'UPDATE catalog_auto_publish_state SET failed_hash = NULL, failure_count = 0, next_retry_at = NULL WHERE id = 1 AND in_flight_until = ? AND failed_hash = ?',
        [lease, sent]
      );
      return {
        ...row,
        failed_hash: null,
        failure_count: 0,
        next_retry_at: null,
      };
    }
    return row;
  }

  /** Asks GitHub for the run; a token it does not give is a run it did not queue. */
  async function dispatch(): Promise<boolean> {
    try {
      const outcome = await dispatchDeploy(
        await sync.token(),
        sync.repository,
        fetchImpl,
        { catalogOnly: true }
      );
      return outcome === 'CAT_PUBLISH_REQUESTED';
    } catch {
      return false;
    }
  }

  /** Notes the run GitHub queued, with its trace, and lets go of the lease. */
  async function settleDispatch(
    sent: {
      catalogSha256: string;
      capturedAt: Date;
      dispatchedAt: Date;
      trigger: Trigger;
    },
    lease: Date
  ): Promise<void> {
    const { catalogSha256, capturedAt, dispatchedAt, trigger } = sent;
    await db.transaction(async (tx) => {
      // O5: the count of this same catalog survives; only a run that goes online clears it.
      await tx.query(
        'UPDATE catalog_auto_publish_state SET last_dispatched_hash = ?, last_dispatched_at = ?, failure_count = CASE WHEN failed_hash = ? THEN failure_count ELSE 0 END, failed_hash = CASE WHEN failed_hash = ? THEN failed_hash ELSE NULL END, next_retry_at = NULL, pending_since = CASE WHEN last_edit_at IS NULL OR last_edit_at < ? THEN NULL ELSE pending_since END, in_flight_until = NULL WHERE id = 1 AND in_flight_until = ?',
        [
          catalogSha256,
          dispatchedAt,
          catalogSha256,
          catalogSha256,
          capturedAt,
          lease,
        ]
      );
      await recordAudit(tx, {
        userId: null,
        action: 'AUTO_CATALOG_PUBLISH',
        entityType: 'publish',
        entityId: 'deploy.yml',
        before: null,
        after: {
          workflow: 'deploy.yml',
          ref: 'main',
          requestedAt: dispatchedAt.toISOString(),
          snapshotCapturedAt: capturedAt.toISOString(),
          catalogSha256,
          trigger,
        },
        ip: null,
      });
    });
    status.forget();
  }

  /** The publication itself, once this process holds the lease. */
  async function publishHeld(
    held: { row: StateRow; lease: Date },
    trigger: Trigger
  ): Promise<AutoPublishOutcome> {
    const { lease } = held;
    const run = await status.latestRun();
    if (run.state === 'publishing') {
      await release(lease);
      return 'SKIP_RUN_ACTIVE';
    }
    if (run.state === 'unavailable') {
      await releaseWaiting(held.row, lease);
      return 'SKIP_GITHUB_UNAVAILABLE';
    }
    const row = await reconcile(held.row, lease, run);
    const { outcome, capturedAt, catalogSha256 } = await sync.syncSnapshot();
    if (catalogSha256 === null) {
      await releaseWaiting(row, lease);
      return 'SKIP_SNAPSHOT_FAILED';
    }
    const failures = failuresOf(row);
    const hashChanged = catalogSha256 !== row.last_dispatched_hash;
    const decision = decideAutoPublish({
      hashChanged,
      // C and I already held: the lease is only given with them, and GitHub has no run under way.
      cooledDown: true,
      idle: true,
      retryPermitted:
        decideFailureRetry(failures, catalogSha256, now()) ===
        'FAILURE_GUARD_ALLOW',
    });
    if (decision === 'AUTO_PUBLISH_SKIP') {
      // Nothing left to send: the batch is over until the next edit, so no sweep reads it again.
      const over = !hashChanged || failuresExhausted(failures, catalogSha256);
      await (over ? releaseSettled(capturedAt, lease) : release(lease));
      return hashChanged ? 'SKIP_FAILURE_GUARD' : 'SKIP_UNCHANGED';
    }
    // Taken before GitHub is asked: the run it creates is never older than this.
    const dispatchedAt = now();
    const stored =
      outcome === 'SNAPSHOT_PUSHED' || outcome === 'SNAPSHOT_UNCHANGED';
    if (!stored || !(await dispatch())) {
      const failure = afterFailure(failures, catalogSha256, now());
      await db.query(
        'UPDATE catalog_auto_publish_state SET failed_hash = ?, failure_count = ?, next_retry_at = ?, in_flight_until = NULL WHERE id = 1 AND in_flight_until = ?',
        [failure.failedHash, failure.failureCount, failure.nextRetryAt, lease]
      );
      return 'FAILED_DISPATCH';
    }
    await settleDispatch(
      { catalogSha256, capturedAt, dispatchedAt, trigger },
      lease
    );
    return 'AUTO_PUBLISH_DISPATCH';
  }

  async function tryAutoPublish(trigger: Trigger): Promise<AutoPublishOutcome> {
    try {
      const held = await acquire();
      return typeof held === 'string' ? held : await publishHeld(held, trigger);
    } catch {
      return 'SKIP_STATE_UNAVAILABLE';
    }
  }

  /** Whether the editorial batch is ready (T1.2) and no wait is running (O6). */
  async function batchReady(): Promise<boolean> {
    const [row] = await db.query<StateRow>(
      'SELECT pending_since, last_edit_at, next_retry_at FROM catalog_auto_publish_state WHERE id = 1'
    );
    const { pending_since: since, next_retry_at: retryAt } = row;
    if (since === null) return false;
    const at = now();
    if (retryAt !== null && at < retryAt) return false;
    return (
      decideEditorialBatch({
        // Only an editorial write marks the row (isEditorialWrite, app.ts).
        editorial: true,
        pending: true,
        windowElapsed: editorialWindowElapsed(since, row.last_edit_at, at),
      }) === 'EDITORIAL_BATCH_READY'
    );
  }

  async function tickEditorial(): Promise<AutoPublishOutcome | null> {
    const ready = await batchReady().catch(() => false);
    return ready ? tryAutoPublish('editorial') : null;
  }

  /** A note on the row that must never reach who saved or published. */
  const note = (work: Promise<unknown>): Promise<void> =>
    work.then(
      () => undefined,
      () => undefined
    );

  return {
    markEditorialPending() {
      const at = now();
      return note(
        db.query(
          'UPDATE catalog_auto_publish_state SET pending_since = COALESCE(pending_since, ?), last_edit_at = ? WHERE id = 1',
          [at, at]
        )
      );
    },
    seedSynchronizedHash: (catalogSha256) =>
      note(
        // Only while nothing was ever sent: a hash emptied by a run that failed must stay empty,
        // or the next start of the API would take that catalog for published.
        db.query(
          'UPDATE catalog_auto_publish_state SET last_dispatched_hash = ? WHERE id = 1 AND last_dispatched_hash IS NULL AND last_dispatched_at IS NULL',
          [catalogSha256]
        )
      ),
    tickEditorial,
    tryAutoPublish,
    recordManualDispatch: ({
      snapshotCapturedAt,
      catalogSha256,
      dispatchedAt,
    }) =>
      note(
        // in_flight_until stays: a publication under way keeps its lease (1214_AN §3).
        db.query(
          'UPDATE catalog_auto_publish_state SET last_dispatched_at = ?, last_dispatched_hash = COALESCE(?, last_dispatched_hash), pending_since = CASE WHEN last_edit_at IS NULL OR last_edit_at < ? THEN NULL ELSE pending_since END, failed_hash = NULL, failure_count = 0, next_retry_at = NULL WHERE id = 1',
          [dispatchedAt, catalogSha256, snapshotCapturedAt]
        )
      ),
    start(report) {
      let last: AutoPublishOutcome | null = null;
      const timer = setInterval(() => {
        void tickEditorial().then((outcome) => {
          if (outcome !== null && outcome !== last) report(outcome);
          last = outcome;
        });
      }, AUTO_PUBLISH_POLL_MS);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}
