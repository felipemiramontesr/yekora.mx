// @vitest-environment jsdom
/**
 * FC 093 F2 evidence of the shared lists: a visitor asks nothing, several controls ask once, a
 * change is published to every listener, and a failed read leaves the page as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as client from '@/lib/api/engagementClient';
import {
  getEngagementSnapshot,
  getServerEngagementSnapshot,
  loadEngagement,
  markEngagement,
  resetEngagement,
  subscribeEngagement,
} from './engagementStore';
import { clearSessionFirstName, saveSessionFirstName } from './sessionHint';

vi.mock('@/lib/api/engagementClient');

const api = vi.mocked(client);
const page = (...slugs: string[]) => ({
  ok: true as const,
  data: {
    items: slugs.map((slug) => ({ slug, addedAt: '2026-12-07T10:00:00Z' })),
  },
});

beforeEach(() => {
  resetEngagement();
  saveSessionFirstName('Ana');
});

afterEach(() => {
  clearSessionFirstName();
  vi.resetAllMocks();
});

describe('the shared lists', () => {
  it('asks nothing of a visitor', async () => {
    clearSessionFirstName();
    await loadEngagement();
    expect(api.listEngagement).not.toHaveBeenCalled();
    expect(getEngagementSnapshot().loaded).toBe(false);
  });

  it('forgets what it knew when the hint is gone', async () => {
    api.listEngagement.mockImplementation(async (list) =>
      list === 'wishlist' ? page('a') : page('b')
    );
    await loadEngagement();
    expect(getEngagementSnapshot().loaded).toBe(true);
    clearSessionFirstName();
    await loadEngagement();
    expect(getEngagementSnapshot().loaded).toBe(false);
    expect(getEngagementSnapshot().wishlist.size).toBe(0);
  });

  it('reads both lists once, even when several controls mount together', async () => {
    api.listEngagement.mockImplementation(async (list) =>
      list === 'wishlist' ? page('a', 'b') : page('c')
    );
    await Promise.all([loadEngagement(), loadEngagement(), loadEngagement()]);
    await loadEngagement();
    expect(api.listEngagement).toHaveBeenCalledTimes(2);
    const now = getEngagementSnapshot();
    expect([...now.wishlist]).toEqual(['a', 'b']);
    expect([...now['stock-alerts']]).toEqual(['c']);
    expect(now.loaded).toBe(true);
  });

  it('leaves the page as it was when a read fails, and tries again later', async () => {
    api.listEngagement.mockResolvedValue({ ok: false, reason: 'offline' });
    await loadEngagement();
    expect(getEngagementSnapshot().loaded).toBe(false);
    api.listEngagement.mockResolvedValue(page('z'));
    await loadEngagement();
    expect(getEngagementSnapshot().loaded).toBe(true);
  });

  it('publishes a change to every listener, and stops after unsubscribing', () => {
    const heard = vi.fn();
    const stop = subscribeEngagement(heard);
    markEngagement('wishlist', 'a', true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(getEngagementSnapshot().wishlist.has('a')).toBe(true);
    markEngagement('wishlist', 'a', false);
    expect(getEngagementSnapshot().wishlist.has('a')).toBe(false);
    stop();
    markEngagement('stock-alerts', 'b', true);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('knows nothing on the server', () => {
    expect(getServerEngagementSnapshot().loaded).toBe(false);
  });
});
