/**
 * Where the page stands when the view of the account area changes (FC 103 F0, T1.1).
 *
 * Every forward move inside the area goes through {@link navigateAccount}, whether it comes from
 * the area itself or from the account menu of the header. It keeps the scroll position of the page
 * being left in its own history entry, pushes the new address and tells the area through
 * {@link ACCOUNT_NAVIGATION_EVENT}. That is a separate event, never a synthetic `popstate`, so the
 * area can tell a click from the browser's Back and Forward. Once the new view is painted, the area
 * calls {@link settleAccountView} with the {@link arrivalOf} the change:
 *
 * - Back or Forward to an entry that kept its position: the position comes back.
 * - Anything else: the page opens at the top, and the focus goes to the main heading of the view,
 *   so a screen reader announces where the person arrived.
 *
 * @module
 */

/** The event the area listens to for a forward move (P = ⊥ of T1.1). */
export const ACCOUNT_NAVIGATION_EVENT = 'yekora:account-navigation';

/** The key under which a history entry keeps the scroll position of its page. */
const SCROLL_KEY = 'yekoraScrollY';

/** What {@link settleAccountView} does to the page (FC 103 T1.1). */
type NavigationEffect = 'RESTORE_SAVED_SCROLL' | 'SCROLL_TOP_FOCUS_HEADING';

/**
 * FC 103 T1.1 · `AccountNavigationScrollGate(P, H)`: `RestoreSavedScroll ⟺ P ∧ H`.
 *
 * @param fromHistory - P: the change is a real `popstate` of the browser (Back or Forward).
 * @param savedScrollY - What the restored entry kept, if anything: H holds when it is a finite number.
 * @returns `RESTORE_SAVED_SCROLL` when P ∧ H, else `SCROLL_TOP_FOCUS_HEADING`.
 */
function positionAfterNavigation(
  fromHistory: boolean,
  savedScrollY: number | null
): NavigationEffect {
  return fromHistory && Number.isFinite(savedScrollY)
    ? 'RESTORE_SAVED_SCROLL'
    : 'SCROLL_TOP_FOCUS_HEADING';
}

/**
 * The scroll position a history entry kept.
 *
 * @param state - `history.state`, or the `state` of a `popstate` event.
 * @returns The position, or null when the entry kept none (or something that is not a number).
 */
function savedScrollOf(state: unknown): number | null {
  if (typeof state !== 'object' || state === null) return null;
  const value = (state as Record<string, unknown>)[SCROLL_KEY];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Opens an address of the area without reloading the page. The current entry keeps its scroll
 * position (merged into its state, which also holds the router's own keys), the new entry is
 * pushed, and the area hears {@link ACCOUNT_NAVIGATION_EVENT}.
 *
 * @param href - The address inside the area.
 */
export function navigateAccount(href: string): void {
  const { history } = globalThis;
  const current: unknown = history.state;
  const kept = typeof current === 'object' && current !== null ? current : {};
  // No URL: the address stays the same, so the router only stores the state.
  history.replaceState({ ...kept, [SCROLL_KEY]: globalThis.scrollY }, '');
  history.pushState(null, '', href);
  globalThis.dispatchEvent(new Event(ACCOUNT_NAVIGATION_EVENT));
}

/**
 * The main heading of the open view: its first `<h2>`, or the page's `<h1>` when the view has none
 * (yet: a console still loading shows a skeleton first).
 *
 * @param root - The element of the area that holds the view.
 * @returns The heading, or null when the page has neither.
 */
function headingOf(root: ParentNode | null): HTMLElement | null {
  return (
    root?.querySelector<HTMLElement>('h2') ??
    globalThis.document.querySelector<HTMLElement>('h1')
  );
}

/** Where a change of view leaves the page: the effect of T1.1, with the position to restore. */
export type Arrival =
  | { effect: 'RESTORE_SAVED_SCROLL'; scrollY: number }
  | { effect: 'SCROLL_TOP_FOCUS_HEADING' };

/**
 * The arrival of a change of view, by {@link positionAfterNavigation}.
 *
 * @param fromHistory - P: a real `popstate` of the browser.
 * @param state - The state of the entry the page arrived at.
 * @returns The arrival.
 */
export function arrivalOf(fromHistory: boolean, state: unknown): Arrival {
  const saved = savedScrollOf(state);
  return saved !== null &&
    positionAfterNavigation(fromHistory, saved) === 'RESTORE_SAVED_SCROLL'
    ? { effect: 'RESTORE_SAVED_SCROLL', scrollY: saved }
    : { effect: 'SCROLL_TOP_FOCUS_HEADING' };
}

/**
 * Puts the page where {@link arrivalOf} said, once the new view is painted.
 *
 * The move is instant (`behavior: 'auto'`): a new view replaces the old one at once, so there is no
 * motion to reduce, whatever the person asked of the system. The heading takes the focus without
 * scrolling again (`preventScroll`); it gets `tabindex="-1"` when it has none, so it can hold the
 * focus without entering the Tab order. The page's `scroll-padding-top` keeps it below the sticky
 * header.
 *
 * @param arrival - What to do.
 * @param root - The element of the area that holds the view.
 */
export function settleAccountView(
  arrival: Arrival,
  root: ParentNode | null
): void {
  if (arrival.effect === 'RESTORE_SAVED_SCROLL') {
    globalThis.scrollTo({ top: arrival.scrollY, behavior: 'auto' });
    return;
  }
  globalThis.scrollTo({ top: 0, behavior: 'auto' });
  const heading = headingOf(root);
  if (heading === null) return;
  if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}
