// @vitest-environment jsdom
/**
 * FC 103 F0 evidence: where a change of view leaves the page (T1.1 · RestoreSavedScroll ⟺ P ∧ H),
 * the forward move shared by the area and the account menu, and the heading that takes the focus.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_NAVIGATION_EVENT,
  arrivalOf,
  navigateAccount,
  settleAccountView,
} from './scrollManager';

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  globalThis.history.replaceState(null, '', '/cuenta/');
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.document.body.innerHTML = '';
});

describe('T1.1 · AccountNavigationScrollGate(P, H)', () => {
  const RESTORE = { effect: 'RESTORE_SAVED_SCROLL', scrollY: 320 };
  const TOP = { effect: 'SCROLL_TOP_FOCUS_HEADING' };
  it.each([
    ['P ⊤ · H ⊤ → RESTORE_SAVED_SCROLL', true, { yekoraScrollY: 320 }, RESTORE],
    ['P ⊤ · H ⊥ → SCROLL_TOP_FOCUS_HEADING', true, null, TOP],
    [
      'P ⊥ · H ⊤ → SCROLL_TOP_FOCUS_HEADING',
      false,
      { yekoraScrollY: 320 },
      TOP,
    ],
    ['P ⊥ · H ⊥ → SCROLL_TOP_FOCUS_HEADING', false, null, TOP],
  ])('%s', (_row, fromHistory, state, arrival) => {
    expect(arrivalOf(fromHistory, state)).toEqual(arrival);
  });

  it.each([
    [{ yekoraScrollY: 0 }, { effect: 'RESTORE_SAVED_SCROLL', scrollY: 0 }],
    [
      { __NA: true, yekoraScrollY: 812.5 },
      { effect: 'RESTORE_SAVED_SCROLL', scrollY: 812.5 },
    ],
    [{ yekoraScrollY: '812' }, TOP],
    [{ yekoraScrollY: Number.NaN }, TOP],
    [{ yekoraScrollY: Number.POSITIVE_INFINITY }, TOP],
    [{ __NA: true }, TOP],
    ['812', TOP],
  ])(
    'H holds only for a finite number the entry kept: %j',
    (state, arrival) => {
      expect(arrivalOf(true, state)).toEqual(arrival);
    }
  );
});

describe('navigateAccount', () => {
  it('keeps the position in the entry it leaves, with the keys already there, then pushes and tells the area', () => {
    globalThis.history.replaceState({ __NA: true }, '');
    vi.stubGlobal('scrollY', 900);
    const told = vi.fn();
    const back = vi.fn();
    globalThis.addEventListener(ACCOUNT_NAVIGATION_EVENT, told);
    globalThis.addEventListener('popstate', back);
    navigateAccount('/cuenta/administracion/');
    expect(globalThis.location.pathname).toBe('/cuenta/administracion/');
    expect(told).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    globalThis.removeEventListener(ACCOUNT_NAVIGATION_EVENT, told);
    globalThis.removeEventListener('popstate', back);
  });

  it('keeps the position on an entry with no state of its own', () => {
    const kept = vi.spyOn(globalThis.history, 'replaceState');
    vi.stubGlobal('scrollY', 120);
    navigateAccount('/cuenta/datos/');
    expect(kept).toHaveBeenCalledWith({ yekoraScrollY: 120 }, '');
    kept.mockRestore();
  });

  it('merges the position into the state the entry already holds', () => {
    globalThis.history.replaceState({ __NA: true }, '');
    const kept = vi.spyOn(globalThis.history, 'replaceState');
    vi.stubGlobal('scrollY', 900);
    navigateAccount('/cuenta/deseos/');
    expect(kept).toHaveBeenCalledWith({ __NA: true, yekoraScrollY: 900 }, '');
    kept.mockRestore();
  });
});

describe('settleAccountView', () => {
  it('RESTORE_SAVED_SCROLL puts the page back, and moves no focus', () => {
    globalThis.document.body.innerHTML = '<h1>Mi cuenta</h1>';
    settleAccountView(
      { effect: 'RESTORE_SAVED_SCROLL', scrollY: 480 },
      globalThis.document.body
    );
    expect(globalThis.scrollTo).toHaveBeenCalledWith({
      top: 480,
      behavior: 'auto',
    });
    expect(globalThis.document.activeElement).toBe(globalThis.document.body);
  });

  it('SCROLL_TOP_FOCUS_HEADING opens at the top on the first h2 of the view, out of the Tab order', () => {
    globalThis.document.body.innerHTML =
      '<h1>Mi cuenta</h1><div id="view"><h2>Administración</h2><h2>Otra</h2></div>';
    const view = globalThis.document.getElementById('view');
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    settleAccountView({ effect: 'SCROLL_TOP_FOCUS_HEADING' }, view);
    expect(globalThis.scrollTo).toHaveBeenCalledWith({
      top: 0,
      behavior: 'auto',
    });
    const heading = globalThis.document.activeElement as HTMLElement;
    expect(heading.textContent).toBe('Administración');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it('leaves a tabindex the heading already has', () => {
    globalThis.document.body.innerHTML =
      '<div id="view"><h2 tabindex="0">Pedidos</h2></div>';
    settleAccountView(
      { effect: 'SCROLL_TOP_FOCUS_HEADING' },
      globalThis.document.getElementById('view')
    );
    expect(
      (globalThis.document.activeElement as HTMLElement).getAttribute(
        'tabindex'
      )
    ).toBe('0');
  });

  it('falls back to the h1 of the page while the view has no h2 (a console still loading)', () => {
    globalThis.document.body.innerHTML =
      '<h1>Mi cuenta</h1><div id="view"></div>';
    settleAccountView(
      { effect: 'SCROLL_TOP_FOCUS_HEADING' },
      globalThis.document.getElementById('view')
    );
    expect(globalThis.document.activeElement?.textContent).toBe('Mi cuenta');
    settleAccountView({ effect: 'SCROLL_TOP_FOCUS_HEADING' }, null);
    expect(globalThis.document.activeElement?.textContent).toBe('Mi cuenta');
  });

  it('only scrolls on a page with no heading at all', () => {
    const stop = settleAccountView(
      { effect: 'SCROLL_TOP_FOCUS_HEADING' },
      null
    );
    expect(globalThis.scrollTo).toHaveBeenCalledTimes(1);
    expect(globalThis.document.activeElement).toBe(globalThis.document.body);
    expect(stop()).toBeUndefined();
  });
});

describe('settleAccountView · a restore waits for the view to grow (FC 103 F2)', () => {
  /** A ResizeObserver the test drives by hand. */
  const watches: Watch[] = [];
  class Watch {
    readonly observe = vi.fn();
    readonly disconnect = vi.fn();
    constructor(readonly grew: () => void) {
      watches.push(this);
    }
  }
  const RESTORE = { effect: 'RESTORE_SAVED_SCROLL', scrollY: 900 } as const;

  beforeEach(() => {
    watches.length = 0;
    vi.stubGlobal('ResizeObserver', Watch);
    vi.stubGlobal('scrollY', 0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('watches nothing when the page already reaches the position', () => {
    vi.stubGlobal('scrollY', 900);
    settleAccountView(RESTORE, null)();
    expect(watches).toHaveLength(0);
  });

  it('watches nothing in a browser with no ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    settleAccountView(RESTORE, null)();
    expect(globalThis.scrollTo).toHaveBeenCalledTimes(1);
  });

  it('tries again as the page grows, and stops once the position is reached', () => {
    settleAccountView(RESTORE, null);
    const watch = watches.at(-1) as Watch;
    expect(watch.observe).toHaveBeenCalledWith(globalThis.document.body);
    watch.grew();
    expect(watch.disconnect).not.toHaveBeenCalled();
    vi.stubGlobal('scrollY', 900);
    watch.grew();
    expect(globalThis.scrollTo).toHaveBeenCalledTimes(3);
    expect(watch.disconnect).toHaveBeenCalledTimes(1);
  });

  it('gives up after its patience runs out', () => {
    vi.useFakeTimers();
    settleAccountView(RESTORE, null);
    vi.advanceTimersByTime(3000);
    expect((watches.at(-1) as Watch).disconnect).toHaveBeenCalledTimes(1);
  });

  it.each(['wheel', 'touchstart', 'keydown', 'pointerdown'])(
    'leaves the page to the person on %s',
    (name) => {
      settleAccountView(RESTORE, null);
      globalThis.dispatchEvent(new Event(name));
      const watch = watches.at(-1) as Watch;
      expect(watch.disconnect).toHaveBeenCalledTimes(1);
      watch.grew();
      expect(globalThis.scrollTo).toHaveBeenCalledTimes(2);
    }
  );

  it('stops when the area moves on to another view', () => {
    const stop = settleAccountView(RESTORE, null);
    stop();
    expect((watches.at(-1) as Watch).disconnect).toHaveBeenCalledTimes(1);
  });
});
