/**
 * FC 116 T1.1 evidence: what GitHub must say for a catalog publication to skip the tests of code,
 * and that any doubt makes a full run.
 */
import { describe, expect, it, vi } from 'vitest';
import { type FastTrackInput, judgeFastTrack } from './decideCatalogFastTrack';
import type { GitHubApi } from './decideDeployRetry';

const SHA = 'a'.repeat(40);
const INPUT: FastTrackInput = {
  event: 'workflow_dispatch',
  ref: 'refs/heads/main',
  sha: SHA,
  catalogOnly: 'true',
  maintenanceWindow: 'false',
};
const CHECK = {
  name: '🔱 Yekora Global Certification',
  status: 'completed',
  conclusion: 'success',
  head_sha: SHA,
  details_url: 'https://github.com/owner/repo/actions/runs/7/job/9',
  app: { slug: 'github-actions' },
};
const RUN = {
  path: '.github/workflows/deploy.yml',
  head_branch: 'main',
  head_sha: SHA,
};
const STATUS = {
  context: 'yekora/api-release',
  state: 'success',
  creator: { login: 'yekora-catalog-publisher[bot]' },
};

/** What a test changes of a GitHub where everything allows the fast lane. */
interface World {
  checks?: object[];
  run?: object;
  statuses?: unknown;
  head?: unknown;
  broken?: string;
}

function github(world: World = {}) {
  return vi.fn<GitHubApi>(async (path) => {
    if (world.broken !== undefined && path.includes(world.broken)) {
      throw new Error('GitHub answered 502');
    }
    if (path.includes('/check-runs'))
      return { check_runs: world.checks ?? [CHECK] };
    if (path.startsWith('/actions/runs/')) return { ...RUN, ...world.run };
    if (path.includes('/statuses')) return world.statuses ?? [STATUS];
    return world.head ?? { commit: { sha: SHA } };
  });
}

describe('judgeFastTrack (FC 116 T1.1)', () => {
  it('takes the fast lane on a certified commit, with its API released, at the head of main', async () => {
    await expect(judgeFastTrack(INPUT, github())).resolves.toBe(
      'FAST_TRACK_ALLOWED'
    );
  });

  it.each([
    ['a push', { event: 'push' }],
    ['a pull request', { event: 'pull_request' }],
    ['another branch', { ref: 'refs/heads/other' }],
    ['a dispatch by hand', { catalogOnly: 'false' }],
    ['a maintenance window', { maintenanceWindow: 'true' }],
  ])('E: %s is a full run, and GitHub is not asked', async (_case, change) => {
    const api = github();
    await expect(judgeFastTrack({ ...INPUT, ...change }, api)).resolves.toBe(
      'FAST_TRACK_NOT_REQUESTED'
    );
    expect(api).not.toHaveBeenCalled();
  });

  it.each<[string, World]>([
    ['no check', { checks: [] }],
    ['a skipped one', { checks: [{ ...CHECK, conclusion: 'skipped' }] }],
    ['one still running', { checks: [{ ...CHECK, status: 'in_progress' }] }],
    ['one of another app', { checks: [{ ...CHECK, app: { slug: 'x' } }] }],
    ['one of no app', { checks: [{ ...CHECK, app: null }] }],
    ['one of another commit', { checks: [{ ...CHECK, head_sha: 'b' }] }],
    ['another check', { checks: [{ ...CHECK, name: 'Other' }] }],
    ['one that names no run', { checks: [{ ...CHECK, details_url: null }] }],
    ['a run of another workflow', { run: { path: 'other.yml' } }],
    ['a run of a pull request', { run: { head_branch: 'feature' } }],
    ['a run of another commit', { run: { head_sha: 'b' } }],
    ['checks GitHub did not give', { broken: '/check-runs' }],
    ['a run GitHub did not give', { broken: '/actions/runs/' }],
  ])('C: with %s the commit is not certified', async (_case, world) => {
    await expect(judgeFastTrack(INPUT, github(world))).resolves.toBe(
      'FAST_TRACK_COMMIT_UNCERTIFIED'
    );
  });

  it('C: a skipped certification of a fast run does not hide the good one', async () => {
    const checks = [{ ...CHECK, conclusion: 'skipped' }, CHECK];
    await expect(judgeFastTrack(INPUT, github({ checks }))).resolves.toBe(
      'FAST_TRACK_ALLOWED'
    );
  });

  it.each<[string, World]>([
    ['no status', { statuses: [] }],
    [
      'one set by someone else',
      { statuses: [{ ...STATUS, creator: { login: 'someone' } }] },
    ],
    ['a pending one', { statuses: [{ ...STATUS, state: 'pending' }] }],
    ['an answer of another shape', { statuses: { message: 'x' } }],
    ['no answer', { broken: '/statuses' }],
  ])('A: with %s the API is not released', async (_case, world) => {
    await expect(judgeFastTrack(INPUT, github(world))).resolves.toBe(
      'FAST_TRACK_API_NOT_RELEASED'
    );
  });

  it.each<[string, World]>([
    ['main moved on', { head: { commit: { sha: 'b' } } }],
    ['main could not be read', { broken: '/branches/main' }],
    ['main answers another shape', { head: {} }],
  ])('S: the commit is stale when %s', async (_case, world) => {
    await expect(judgeFastTrack(INPUT, github(world))).resolves.toBe(
      'FAST_TRACK_STALE_COMMIT'
    );
  });
});
