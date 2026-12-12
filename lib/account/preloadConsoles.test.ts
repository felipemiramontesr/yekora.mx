// @vitest-environment jsdom
/**
 * FC 103 F0 evidence (T2.2): the consoles are fetched ahead of a click only when the session may
 * open them. A buyer fetches none of the staff's; the staff fetch theirs one by one, when the
 * browser is idle, and nothing when the browser saves data.
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import {
  type ConsoleChunks,
  preloadConsole,
  preloadWhenIdle,
} from './preloadConsoles';

const BUYER = { roles: ['customer'], permissions: ['account:self'] };
const CATALOGUER = {
  roles: ['staff_catalog'],
  permissions: ['account:self', 'catalog:write'],
};
const OWNER = {
  roles: ['owner'],
  permissions: [
    'account:self',
    'catalog:write',
    'sellers:manage',
    'invoices:read',
    'pos:sell',
    'returns:view',
    'inventory:read',
    'pricing:read',
    'crm:read',
    'campaigns:read',
    'orders:retention',
    'users:manage',
    'shipping:manage',
  ],
};

/** The staff's consoles (every chunk but the four of the buyer's own account). */
const STAFF = [
  'catalog',
  'users',
  'invoicing',
  'pos',
  'returns',
  'inventory',
  'pricing',
  'crm',
  'campaigns',
  'retention',
  'operations',
  'shipping',
] as const;
const OWN = ['security', 'wishlist', 'reviews', 'privacy'] as const;

/** A fresh loader for each of the 16 consoles, as AccountApp declares them. */
function chunks(): Record<
  (typeof STAFF)[number] | (typeof OWN)[number],
  Mock<() => Promise<unknown>>
> &
  ConsoleChunks {
  const entries = [...STAFF, ...OWN].map((section) => [
    section,
    vi.fn(async (): Promise<unknown> => ({ section })),
  ]);
  return Object.fromEntries(entries);
}

/** Lets every queued idle task and its promise run. */
async function drain() {
  for (let round = 0; round < 40; round += 1) {
    await vi.runAllTimersAsync();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('preloadConsole', () => {
  it('fetches a console the session may open, once', async () => {
    const all = chunks();
    expect(preloadConsole(CATALOGUER, 'catalog', all)).not.toBeNull();
    expect(preloadConsole(CATALOGUER, 'catalog', all)).toBeNull();
    expect(all.catalog).toHaveBeenCalledTimes(1);
  });

  it('never fetches a console the session may not open, nor one with no chunk', () => {
    const all = chunks();
    for (const section of STAFF) {
      expect(preloadConsole(BUYER, section, all)).toBeNull();
    }
    expect(preloadConsole(OWNER, 'moderation', all)).toBeNull();
    for (const section of STAFF) expect(all[section]).not.toHaveBeenCalled();
  });

  it('asks again later for a chunk that failed to arrive', async () => {
    const all = chunks();
    all.users.mockRejectedValueOnce(new Error('offline'));
    await preloadConsole(OWNER, 'users', all);
    expect(preloadConsole(OWNER, 'users', all)).not.toBeNull();
    expect(all.users).toHaveBeenCalledTimes(2);
  });
});

describe('preloadWhenIdle', () => {
  it('a buyer fetches 0 chunks of the staff, only the consoles of her own account', async () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    const all = chunks();
    preloadWhenIdle(BUYER, all);
    await drain();
    for (const section of STAFF) expect(all[section]).not.toHaveBeenCalled();
    for (const section of OWN) expect(all[section]).toHaveBeenCalledTimes(1);
  });

  it('the owner fetches each console she may open, one per idle moment', async () => {
    const idle: (() => void)[] = [];
    vi.stubGlobal('requestIdleCallback', (task: () => void) => idle.push(task));
    vi.stubGlobal('cancelIdleCallback', vi.fn());
    const all = chunks();
    preloadWhenIdle(OWNER, all);
    expect(idle).toHaveLength(1);
    idle.shift()?.();
    await vi.runAllTimersAsync();
    expect(idle).toHaveLength(1);
    while (idle.length > 0) {
      idle.shift()?.();
      await vi.runAllTimersAsync();
    }
    for (const section of [...STAFF, ...OWN]) {
      expect(all[section]).toHaveBeenCalledTimes(1);
    }
  });

  it('stops what has not started when the area goes', async () => {
    const cancelIdle = vi.fn();
    vi.stubGlobal('requestIdleCallback', () => 7);
    vi.stubGlobal('cancelIdleCallback', cancelIdle);
    const stop = preloadWhenIdle(OWNER, chunks());
    stop();
    expect(cancelIdle).toHaveBeenCalledWith(7);
  });

  it('stops after the console that was already on its way', async () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    const all = chunks();
    const stop = preloadWhenIdle(OWNER, all);
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    await drain();
    expect(all.catalog).toHaveBeenCalledTimes(1);
    expect(all.users).not.toHaveBeenCalled();
  });

  it('has nothing to stop when the session may open no console', () => {
    expect(() => preloadWhenIdle(BUYER, { catalog: vi.fn() })()).not.toThrow();
  });

  it('fetches nothing for a browser that saves data', async () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    const all = chunks();
    preloadWhenIdle(OWNER, all)();
    await drain();
    for (const section of [...STAFF, ...OWN]) {
      expect(all[section]).not.toHaveBeenCalled();
    }
  });
});
