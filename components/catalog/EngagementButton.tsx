'use client';

import type { ReactNode } from 'react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Locale } from '@/app/i18n';
import {
  getEngagementSnapshot,
  getServerEngagementSnapshot,
  loadEngagement,
  markEngagement,
  subscribeEngagement,
} from '@/lib/account/engagementStore';
import {
  type PendingAction,
  signInThenReturnPath,
  takeAlertConfirmation,
} from '@/lib/account/returnPath';
import { readSessionFirstName } from '@/lib/account/sessionHint';
import {
  addEngagement,
  type EngagementFailure,
  type EngagementList,
  removeEngagement,
} from '@/lib/api/engagementClient';

/** The words of one control: what it offers, what it says once it is on, and what went wrong. */
interface EngagementLabels {
  /** Name of the control while it is off. */
  off: string;
  /** Name of the control while it is on. */
  on: string;
  /** Said once, after the person turns it on (the e-mail promise of an alert), if any. */
  confirmed?: string;
  /** The list is full. */
  full: string;
  /** Anything else that stopped the change. */
  error: string;
}

/** Props of {@link EngagementButton}. */
interface EngagementButtonProps {
  /** The list this control writes to. */
  list: EngagementList;
  /** What a visitor asked for, if they have to sign in first. */
  action: PendingAction;
  /** The product. */
  slug: string;
  /** The page of the product, where a visitor returns after signing in. */
  productPath: string;
  /** Language of the page. */
  locale: Locale;
  /** The words of the control. */
  labels: EngagementLabels;
  /** The icon, which fills in when the control is on. */
  icon: (props: { on: boolean }) => ReactNode;
  /** Whether the name shows as text next to the icon, or only the icon is seen. */
  showText: boolean;
  /**
   * What is missing before it can be used (the size or the color of a family, FC 148 T1.3): while
   * it says something, the control shows it as its name and does nothing.
   */
  waiting?: string;
  /** Extra classes of the button (its place in a card). */
  className?: string;
}

/** What a failed write says. */
function wordsOf(reason: EngagementFailure, labels: EngagementLabels): string {
  return reason === 'ENGAGEMENT_CAP_REACHED' ? labels.full : labels.error;
}

/**
 * One toggle of the wishlist or the stock alerts (FC 093 F2): pressed when the product is in the
 * list, and a link to sign in when the visitor has no session. It is disabled in the prerendered
 * HTML and enabled once mounted, so a click before React attaches is never lost (FC 045), and its
 * size never changes: a heart is 44×44 px, an alert a 48 px high button.
 */
export function EngagementButton({
  list,
  action,
  slug,
  productPath,
  locale,
  labels,
  icon: Icon,
  showText,
  waiting,
  className = '',
}: Readonly<EngagementButtonProps>) {
  const lists = useSyncExternalStore(
    subscribeEngagement,
    getEngagementSnapshot,
    getServerEngagementSnapshot
  );
  const [mounted, setMounted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  useEffect(() => {
    setMounted(true);
    void loadEngagement();
    // Back from signing in with the alert saved: say the promise of the e-mail, once.
    if (labels.confirmed && takeAlertConfirmation()) setSaid(labels.confirmed);
  }, []);
  const on = waiting === undefined && lists[list].has(slug);
  const signIn = () =>
    globalThis.location.assign(
      signInThenReturnPath(locale, productPath, action, slug)
    );

  const toggle = async () => {
    if (readSessionFirstName() === null) {
      signIn();
      return;
    }
    setBusy(true);
    setSaid('');
    const result = on
      ? await removeEngagement(list, slug)
      : await addEngagement(list, slug);
    setBusy(false);
    if (result.ok) {
      markEngagement(list, slug, !on);
      if (!on && labels.confirmed) setSaid(labels.confirmed);
    } else if (result.reason === 'SESSION_INVALID_OR_EXPIRED') {
      signIn();
    } else {
      setSaid(wordsOf(result.reason, labels));
    }
  };

  const name = waiting ?? (on ? labels.on : labels.off);
  return (
    <>
      <button
        type="button"
        disabled={!mounted || busy || waiting !== undefined}
        aria-pressed={on}
        aria-label={showText ? undefined : name}
        title={showText ? undefined : name}
        onClick={() => void toggle()}
        className={`inline-flex min-h-11 items-center justify-center gap-2 ${waiting === undefined ? 'disabled:cursor-wait' : 'disabled:cursor-not-allowed disabled:opacity-60'} ${showText ? 'min-w-11 rounded-md border border-petroleo/40 px-4 font-semibold' : 'size-11 rounded-full bg-white/90'} ${className}`}
      >
        <Icon on={on} />
        {showText && <span>{name}</span>}
      </button>
      {said !== '' && (
        <output className={showText ? 'mt-2 block text-sm' : 'sr-only'}>
          {said}
        </output>
      )}
    </>
  );
}
