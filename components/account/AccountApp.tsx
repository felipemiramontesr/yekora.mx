'use client';

import { resetEngagement } from '@/lib/account/engagementStore';
import dynamic from 'next/dynamic';
import {
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  type AccountView,
  accountPath,
  type CatalogSection,
  parseAccountPath,
} from '@/lib/account/accountPaths';
import type { MeResponse } from '@/lib/account/authTypes';
import {
  readSessionCache,
  saveSessionCache,
  type SessionCache,
} from '@/lib/account/sessionCache';
import {
  clearSessionFirstName,
  firstNameOf,
  readSessionFirstName,
  saveSessionFirstName,
  subscribeSessionHint,
} from '@/lib/account/sessionHint';
import { me } from '@/lib/api/accountClient';
import { onSessionExpired } from '@/lib/api/http';
import {
  decideSessionEviction,
  SESSION_RECHECK_MS,
} from '@/lib/account/sessionEvictionGate';
import {
  type PendingReturn,
  pendingReturnOf,
  rememberAlertConfirmation,
} from '@/lib/account/returnPath';
import { addEngagement } from '@/lib/api/engagementClient';
import { canOpen, isOwner } from '@/lib/account/sections';
import { readPaymentsHealth } from '@/lib/api/operationsClient';
import {
  type ConsoleChunks,
  preloadConsole,
  preloadWhenIdle,
} from '@/lib/account/preloadConsoles';
import {
  ACCOUNT_NAVIGATION_EVENT,
  type Arrival,
  arrivalOf,
  navigateAccount,
  settleAccountView,
} from '@/lib/account/scrollManager';
import { fill } from '@/lib/catalog/format';
import { fetchLiveProduct } from '@/lib/catalog/livePrice';
import { routeFor } from '@/lib/routes';
import {
  BackupCodes,
  type Channel,
  CodeForm,
  EnrollForm,
  failureText,
  ForgotForm,
  RegisterForm,
  ResetForm,
  SignInForm,
} from './AccountForms';
import { OrderDetailView, OrderList } from './AccountOrders';
import { BuyerReturnsList } from './BuyerReturnsList';
import { ConsoleTabs } from './consoleParts';
import { AccountAdminHub } from './AccountAdminHub';
import { AccountPaymentMethods } from './AccountPaymentMethods';
import { AccountProfileAddresses } from './AccountProfileAddresses';
import { SessionSkeleton } from './SessionSkeleton';
import { AccountFiscalProfile } from './AccountFiscalProfile';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { ConsoleSkeleton } from '../ui/ConsoleSkeleton';
import { Breadcrumbs } from '../ui/Breadcrumbs';
import type { InvoicingTexts } from './AccountInvoicesConsole';
import type { FiscalTexts } from './invoiceShared';
import type { StaffSession, UsersTexts } from './AccountUsersConsole';
import type { PosTexts } from './PosSale';
import type { ReturnsTexts } from './CounterReturn';
import type { StorePickerTexts } from './StorePicker';
import type { ShippingAdminTexts } from './ShippingAdminConsole';
import type { CatalogTexts } from './catalog/catalogTexts';

/**
 * The chunk of each console of the area, by the section that opens it (FC 103 F0, T2.2): the
 * consoles below load from here, and lib/account/preloadConsoles fetches here, ahead of a click,
 * only what the session may open. Each one stays a chunk of its own.
 */
const CONSOLE_CHUNKS = {
  catalog: () => import('./catalog/CatalogConsole'),
  users: () => import('./AccountUsersConsole'),
  invoicing: () => import('./AccountInvoicesConsole'),
  security: () => import('./AccountSecurity'),
  wishlist: () => import('./AccountWishlist'),
  reviews: () => import('./AccountReviews'),
  privacy: () => import('./AccountPrivacy'),
  pos: () => import('./AccountPosConsole'),
  returns: () => import('./ReturnsConsole'),
  inventory: () => import('./AccountInventoryConsole'),
  pricing: () => import('./AccountPricingConsole'),
  crm: () => import('./AccountCrmConsole'),
  campaigns: () => import('./AccountCampaignsConsole'),
  retention: () => import('./AdminRetentionConsole'),
  'mail-templates': () => import('./AccountMailTemplatesConsole'),
  operations: () => import('./AccountOperationsConsole'),
  locations: () => import('./AccountLocationsConsole'),
  shipping: () => import('./ShippingAdminConsole'),
} satisfies ConsoleChunks;

/**
 * The catalog console, in its own chunk (FC 043 T1.3, T2.4): only an account with
 * `catalog:write` opens it, so buyers never download it with `/cuenta/`. `ssr: false` because it
 * only ever renders after sign-in, in the browser. While the chunk arrives the console's place
 * holds a {@link ConsoleSkeleton} with no words (`loading` gets no props, FC 103 T2.2); once
 * loaded, the console shows its own «Cargando…» until the API answers.
 */
const CatalogConsole = dynamic<{
  texts: CatalogTexts;
  locale: Locale;
  open: CatalogSection | null;
  pager: Messages['account']['cursorPager'];
  inventoryHref: string | null;
  hrefOf: (section: CatalogSection) => string;
  onOpen: (section: CatalogSection) => void;
}>(() => CONSOLE_CHUNKS.catalog().then((module) => module.CatalogConsole), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/**
 * The panel of users and roles, in its own chunk too (FC 072 F2): only the owner and the
 * administrators open it, so nobody else downloads it with `/cuenta/`.
 */
const AccountUsersConsole = dynamic<{
  texts: UsersTexts;
  session: StaffSession;
}>(() => CONSOLE_CHUNKS.users().then((module) => module.AccountUsersConsole), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/**
 * The queue of invoice requests, in its own chunk (FC 077): only an account with `invoices:read`
 * opens it.
 */
const AccountInvoicesConsole = dynamic<{
  texts: InvoicingTexts;
  pager: Messages['account']['cursorPager'];
  fiscal: FiscalTexts;
  exampleLabel: string;
  locale: Locale;
  canUpload: boolean;
  canRequest: boolean;
}>(
  () =>
    CONSOLE_CHUNKS.invoicing().then((module) => module.AccountInvoicesConsole),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/** «Seguridad» of the account, in its own chunk (FC 079): most visits never open it. */
const AccountSecurity = dynamic<{
  messages: Messages['account'];
  locale: Locale;
  user: MeResponse;
}>(() => CONSOLE_CHUNKS.security().then((module) => module.AccountSecurity), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/** «Lista de deseos» of the account, in its own chunk (FC 093): most visits never open it. */
const AccountWishlist = dynamic<{
  texts: Messages['account']['wishlist'];
  locale: Locale;
}>(() => CONSOLE_CHUNKS.wishlist().then((module) => module.AccountWishlist), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/** «Mis reseñas» of the account, and the moderation queue for who may (FC 094), in its own chunk. */
const AccountReviews = dynamic<{
  texts: Messages['account']['reviews'];
  exampleLabel: string;
  locale: Locale;
  canModerate: boolean;
}>(() => CONSOLE_CHUNKS.reviews().then((module) => module.AccountReviews), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/** «Privacidad» of the account, in its own chunk (FC 080). */
const AccountPrivacy = dynamic<{
  messages: Messages['account'];
  locale: Locale;
  area: string;
  onNavigate: (view: AccountView) => void;
}>(() => CONSOLE_CHUNKS.privacy().then((module) => module.AccountPrivacy), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/** The point of sale, in its own chunk (FC 076): only the counter staff opens it. */
const AccountPosConsole = dynamic<{
  texts: PosTexts;
  storeTexts: StorePickerTexts;
  locale: Locale;
  canSell: boolean;
  canShift: boolean;
}>(() => CONSOLE_CHUNKS.pos().then((module) => module.AccountPosConsole), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/**
 * The board of returns, in its own chunk (FC 073): only an account with `returns:view` opens it,
 * so nobody else downloads it with `/cuenta/`.
 */
const ReturnsConsole = dynamic<{
  texts: ReturnsTexts;
  storeTexts: StorePickerTexts;
  pager: Messages['account']['cursorPager'];
  locale: Locale;
  canPrepare: boolean;
  canConfirm: boolean;
}>(() => CONSOLE_CHUNKS.returns().then((module) => module.ReturnsConsole), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/**
 * The inventory, in its own chunk (FC 084): only an account with `inventory:read` opens it.
 */
const InventoryConsole = dynamic<{
  texts: Messages['account']['inventory'];
  storeTexts: StorePickerTexts;
  pager: Messages['account']['cursorPager'];
  exampleLabel: string;
  loading: string;
  locale: Locale;
  canWrite: boolean;
}>(
  () =>
    CONSOLE_CHUNKS.inventory().then((module) => module.AccountInventoryConsole),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/**
 * The offers and the coupons, in their own chunk (FC 085): only an account with `pricing:read`
 * opens them.
 */
const PricingConsole = dynamic<{
  texts: Messages['account']['pricing'];
  disciplines: Messages['account']['catalog']['products']['disciplineNames'];
  pager: Messages['account']['cursorPager'];
  exampleLabel: string;
  loading: string;
  locale: Locale;
  canWrite: boolean;
}>(
  () => CONSOLE_CHUNKS.pricing().then((module) => module.AccountPricingConsole),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/**
 * The customers, their card, notes and tags, in their own chunk (FC 087): only an account with
 * `crm:read` opens them.
 */
const CrmConsole = dynamic<{
  texts: Messages['account']['crm'];
  pager: Messages['account']['cursorPager'];
  statuses: Messages['account']['statuses'];
  exampleLabel: string;
  locale: Locale;
  canWrite: boolean;
}>(() => CONSOLE_CHUNKS.crm().then((module) => module.AccountCrmConsole), {
  ssr: false,
  loading: () => <ConsoleSkeleton />,
});

/**
 * The e-mail campaigns and the health of the sending domain, in their own chunk (FC 088): only an
 * account with `campaigns:read` opens them.
 */
const CampaignsConsole = dynamic<{
  texts: Messages['account']['campaigns'];
  segments: Messages['account']['crm']['segments'];
  pager: Messages['account']['cursorPager'];
  exampleLabel: string;
  locale: Locale;
  canWrite: boolean;
}>(
  () =>
    CONSOLE_CHUNKS.campaigns().then((module) => module.AccountCampaignsConsole),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/**
 * The retention console, in its own chunk (FC 095): only the owner (`orders:retention`) opens it,
 * so nobody else downloads it with `/cuenta/`.
 */
const RetentionConsole = dynamic<{
  texts: Messages['account']['retention'];
  exampleLabel: string;
  locale: Locale;
}>(
  () =>
    CONSOLE_CHUNKS.retention().then((module) => module.AdminRetentionConsole),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/**
 * The mail panel, in its own chunk (FC 102): only the owner and the administrators
 * (`mail:templates`) open it, so nobody else downloads it with `/cuenta/`.
 */
const MailTemplatesConsole = dynamic<{
  texts: Messages['account']['mailTemplates'];
  exampleLabel: string;
  locale: Locale;
}>(
  () =>
    CONSOLE_CHUNKS['mail-templates']().then(
      (module) => module.AccountMailTemplatesConsole
    ),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/**
 * The operations console, in its own chunk (FC 099): only the owner and the administrators
 * (`users:manage`) open it, so nobody else downloads it with `/cuenta/`.
 */
const OperationsConsole = dynamic<{
  texts: Messages['account']['operations'];
  exampleLabel: string;
  locale: Locale;
  isOwner: boolean;
}>(
  () =>
    CONSOLE_CHUNKS.operations().then(
      (module) => module.AccountOperationsConsole
    ),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/**
 * The stores, in their own chunk (FC 131): only the owner and the administrators
 * (`locations:manage`) open them, so nobody else downloads them with `/cuenta/`.
 */
const LocationsConsole = dynamic<{
  texts: Messages['account']['locations'];
  exampleLabel: string;
}>(
  () =>
    CONSOLE_CHUNKS.locations().then((module) => module.AccountLocationsConsole),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/**
 * The shipping console, in its own chunk (FC 061): only an account with `shipping:manage` opens
 * it, so nobody else downloads it with `/cuenta/`.
 */
const ShippingAdminConsole = dynamic<{
  texts: ShippingAdminTexts;
  locale: Locale;
}>(
  () => CONSOLE_CHUNKS.shipping().then((module) => module.ShippingAdminConsole),
  { ssr: false, loading: () => <ConsoleSkeleton /> }
);

/** Props of {@link AccountApp}. */
interface AccountAppProps {
  /** Language of the page. */
  locale: Locale;
  /** `account` texts. */
  messages: Messages['account'];
  /** Payment method names (`checkout.method.options`). */
  methods: Messages['checkout']['method']['options'];
}

/** Where the person stands in the area. */
type Stage =
  | {
      kind: 'signIn';
      email: string;
      notice: NoticeState;
      /** The session ended while this tab used it (FC 101 T1.2): say so above the form. */
      evicted?: boolean;
    }
  | { kind: 'register' }
  | { kind: 'forgot'; email: string; notice?: string }
  | { kind: 'reset'; token: string; invite: boolean }
  | { kind: 'code'; challengeId: string; channel: Channel; email: string }
  | { kind: 'enroll'; challengeId: string }
  | { kind: 'backup'; codes: string[] }
  | { kind: 'signedIn'; user: MeResponse };

const signedOut = (notice: NoticeState = null): Stage => ({
  kind: 'signIn',
  email: '',
  notice,
});

/**
 * Runs what a visitor asked for before signing in. The variant chosen in the page of a family comes
 * named in the address (FC 148), so the catalog has to say it is that SKU of that family; when it
 * does not, or cannot answer, nothing is saved.
 */
async function runPending(
  { action, slug, chosen }: PendingReturn,
  locale: Locale
): Promise<void> {
  if (slug === null) return;
  if (chosen !== null) {
    const live = await fetchLiveProduct(slug, locale);
    if (live?.sku !== chosen.sku || live.family?.slug !== chosen.familySlug)
      return;
  }
  const list = action === 'wishlist' ? 'wishlist' : 'stock-alerts';
  const result = await addEngagement(list, slug);
  if (result.ok && list === 'stock-alerts') rememberAlertConfirmation();
}

/** Whether the address asks for the sign-up form (`?action=register`, FC 047): the header's «Crear cuenta». */
function registerRequested(search: string): boolean {
  return new URLSearchParams(search).get('action') === 'register';
}

/**
 * The form a visitor's click in the header asks for (FC 056 T1.1): the header's «Crear cuenta» is
 * `?action=register`, and «Entrar» is the area's own address with nothing after it.
 *
 * @param current - What the person is looking at.
 * @param asked - `register` or `signIn`, the intention of the click.
 * @returns The next stage. A signed-in person is left alone (the header offers them no such
 *   links), and so are the backup codes: they are shown once, and a click in the menu must never
 *   take them away before they are saved (T2.3).
 */
function stageAsked(current: Stage, asked: 'register' | 'signIn'): Stage {
  if (current.kind === 'signedIn' || current.kind === 'backup') return current;
  if (current.kind === asked) return current;
  return asked === 'register' ? { kind: 'register' } : signedOut();
}

/** The token of a mailed reset link (FC 042): `?action=reset-password&token=<64 hex>`. */
const RESET_TOKEN = /^[0-9a-f]{64}$/;

/** Whether the address is a reset link (`?action=reset-password`), with or without a usable token. */
function resetRequested(search: string): boolean {
  return new URLSearchParams(search).get('action') === 'reset-password';
}

/**
 * Whether the reset link is a staff invitation (FC 100 T1.3): the API marks it `invite=1`. It only
 * changes the words of the page; the token is checked and spent exactly like any other.
 *
 * @param search - `location.search`.
 * @returns True for an invitation.
 */
function inviteRequested(search: string): boolean {
  return new URLSearchParams(search).get('invite') === '1';
}

/**
 * The reset token the address carries, if any.
 *
 * @param search - `location.search`.
 * @returns The token, or null.
 */
function resetTokenOf(search: string): string | null {
  const query = new URLSearchParams(search);
  const token = query.get('token') ?? '';
  return query.get('action') === 'reset-password' && RESET_TOKEN.test(token)
    ? token
    : null;
}

/**
 * The account area (FC 028 F2, ADR 0011): one client-rendered page that signs the person in
 * (password, then the mailed code or the authenticator; staff enrol the authenticator the first
 * time) and then shows their orders and, with `orders:read`, the panel's. The API decides every
 * access (143_AN B4); this page only shows what the API answered. Sub-paths name the open view
 * (lib/account/accountPaths.ts), so an order can be linked and the back button works.
 */
export function AccountApp({
  locale,
  messages,
  methods,
}: Readonly<AccountAppProps>) {
  const area = routeFor('account', locale);
  // The sign-in form is what almost every visitor needs, so it is in the prerendered page and
  // shows at once; the session is checked behind it and replaces it only when there is one.
  // Waiting for the API first made the page jump from a loading line to the form, seconds
  // later when Hostinger had put the API to sleep.
  const [stage, setStage] = useState<Stage>(() => signedOut());
  // FC 053 F2: what this tab kept of the account, read once mounted (the prerendered page has no
  // tab yet). It only paints the greeting; the API still confirms the session behind it.
  const [cached, setCached] = useState<SessionCache | null>(null);
  const [view, setView] = useState<AccountView>({
    tab: 'orders',
    orderNumber: null,
  });
  // FC 101 F1: the stage as the listeners outside render see it, and when the API last confirmed
  // the session, so a return to the tab after a while asks again. It is updated before the
  // browser paints, so no event that follows what the person sees can read an older stage.
  const stageRef = useRef<Stage>(stage);
  const confirmedAt = useRef(0);
  useLayoutEffect(() => {
    stageRef.current = stage;
  }, [stage]);
  // FC 103 T1.1: where the last change of view leaves the page, applied once the view is painted.
  // A new object each time, so two moves to the same view still settle twice.
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      arrival === null ? undefined : settleAccountView(arrival, box.current),
    [arrival]
  );

  /** Leaves any address inside the area for the area itself, which then shows the sign-in form. */
  const leaveInside = useCallback(() => {
    if (globalThis.location.pathname === area) return;
    globalThis.history.replaceState(null, '', area);
    setView(parseAccountPath(area, area));
  }, [area]);

  /**
   * Puts the person out (FC 101 T1.2, `SESSION_EVICTED_WITH_NOTICE`): the session ended while
   * this tab used it. The console goes away at once, the address leaves the inside of the area,
   * the hint, the cache and the saved lists are erased (the header and other tabs follow) and a
   * notice says what happened and that the last change may need repeating.
   */
  const evict = useCallback(() => {
    leaveInside();
    setCached(null);
    setStage({ kind: 'signIn', email: '', notice: null, evicted: true });
    resetEngagement();
    clearSessionFirstName();
  }, [leaveInside]);

  useEffect(
    () =>
      onSessionExpired(() => {
        const verdict = decideSessionEviction(
          true,
          stageRef.current.kind === 'signedIn'
        );
        // Before a session is confirmed only `me()` meets this, and loadSession takes that quiet way.
        if (verdict === 'SESSION_EVICTED_WITH_NOTICE') evict();
      }),
    [evict]
  );

  /**
   * Asks the API again whether the session lives, when it was last confirmed more than
   * {@link SESSION_RECHECK_MS} ago (FC 101 F1). A session that ended reaches
   * {@link onSessionExpired} and puts the person out; any other answer keeps what is open.
   */
  const recheck = useCallback(() => {
    if (stageRef.current.kind !== 'signedIn') return;
    if (Date.now() - confirmedAt.current <= SESSION_RECHECK_MS) return;
    void me().then((result) => {
      if (result.ok) confirmedAt.current = Date.now();
    });
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (globalThis.document.visibilityState === 'visible') recheck();
    };
    globalThis.document.addEventListener('visibilitychange', onVisible);
    return () =>
      globalThis.document.removeEventListener('visibilitychange', onVisible);
  }, [recheck]);

  /**
   * Asks the API who is signed in. The first check runs behind the form: when it finds no
   * session, it only touches a sign-in form still waiting, never someone who has meanwhile moved
   * on to the code or to sign-up (the API may answer seconds later, after a cold start).
   */
  const loadSession = useCallback(
    async (behindForm = false) => {
      const result = await me();
      if (result.ok) {
        // FC 046: the header greets by this first name; the API stays the proof.
        const firstName = firstNameOf(result.data.fullName);
        saveSessionFirstName(firstName);
        saveSessionCache(result.data, firstName);
        confirmedAt.current = Date.now();
        setStage({ kind: 'signedIn', user: result.data });
        return;
      }
      // FC 101 T1.2: one way for each answer. A session this tab held is put out by the listener
      // of onSessionExpired; another refusal keeps it.
      const verdict = decideSessionEviction(
        result.reason === 'SESSION_INVALID_OR_EXPIRED',
        stageRef.current.kind === 'signedIn'
      );
      if (stageRef.current.kind === 'signedIn') return;
      // Signed out is the usual answer, cleared once and in silence, outside the area's inside
      // pages; anything else is worth saying.
      const quiet = verdict === 'SIGNIN_QUIET_REDIRECT';
      if (quiet) {
        clearSessionFirstName();
        resetEngagement();
        setCached(null);
        leaveInside();
      }
      const next = signedOut(
        quiet
          ? null
          : { tone: 'error', text: failureText(messages, result.reason) }
      );
      setStage((current) =>
        behindForm && current.kind !== 'signIn' ? current : next
      );
    },
    [messages, leaveInside]
  );

  useEffect(() => {
    const read = () => {
      const { pathname, search } = globalThis.location;
      setView(parseAccountPath(pathname, area));
      // FC 047, FC 056: the header's «Crear cuenta» and «Entrar», from inside the area, ask for the
      // sign-up or the sign-in form, whichever form the visitor was in (the forms are not
      // addresses, so the address alone could not tell).
      if (registerRequested(search)) {
        globalThis.history.replaceState(null, '', area);
        setStage((current) => stageAsked(current, 'register'));
      } else if (pathname === area && search === '') {
        setStage((current) => stageAsked(current, 'signIn'));
      }
    };
    read();
    // FC 101 F1: Back and Forward never bring an inside page back without a confirmed session.
    // It only leaves the inside page: the form the visitor is in stays, as for any address that
    // is not one of the header's two intentions (FC 056).
    // FC 103 T1.1: a real popstate (P = ⊤) may bring back the position its entry kept; a move of the
    // area or of the account menu (ACCOUNT_NAVIGATION_EVENT, P = ⊥) opens the view at the top.
    const change = (fromHistory: boolean) => {
      const inside = globalThis.location.pathname !== area;
      if (inside && stageRef.current.kind !== 'signedIn') leaveInside();
      else read();
      setArrival(arrivalOf(fromHistory, globalThis.history.state));
    };
    const onHistory = () => change(true);
    const onForward = () => change(false);
    // FC 042: a mailed reset link opens the new-password form. Its token leaves the address bar
    // at once, so it stays out of the history, of a shared screen and of any Referer.
    const token = resetTokenOf(globalThis.location.search);
    if (token === null && resetRequested(globalThis.location.search)) {
      // FC 062 T2.1: a reset link with no usable token cannot reset anything; open the form that
      // asks for a new one, with the reason, instead of an unexplained sign-in form.
      globalThis.history.replaceState(null, '', area);
      setStage({
        kind: 'forgot',
        email: '',
        notice: messages.reset.missingLink,
      });
    } else if (token === null) {
      setCached(readSessionFirstName() === null ? null : readSessionCache());
      void loadSession(true);
    } else {
      const invite = inviteRequested(globalThis.location.search);
      globalThis.history.replaceState(null, '', area);
      setStage({ kind: 'reset', token, invite });
    }
    globalThis.addEventListener('popstate', onHistory);
    globalThis.addEventListener(ACCOUNT_NAVIGATION_EVENT, onForward);
    // The area puts the page itself (T1.1): the browser's own restoration would act before the view
    // it restores is painted. Given back as it was when the area goes.
    const restoration = globalThis.history.scrollRestoration;
    globalThis.history.scrollRestoration = 'manual';
    // FC 046: signing out from the header, or from another tab, erases the hint; this area then
    // shows the sign-in form instead of a session that no longer exists.
    const unsubscribe = subscribeSessionHint(() => {
      if (readSessionFirstName() === null) {
        resetEngagement();
        setStage((current) =>
          current.kind === 'signedIn' ? signedOut() : current
        );
      }
    });
    return () => {
      globalThis.removeEventListener('popstate', onHistory);
      globalThis.removeEventListener(ACCOUNT_NAVIGATION_EVENT, onForward);
      globalThis.history.scrollRestoration = restoration;
      unsubscribe();
    };
  }, [area, loadSession, leaveInside]);

  // FC 093 T2.4: a visitor who pressed the heart or «Avísame» came here with `?next=` and `action`;
  // once the session opens the action runs, and they return to the product that asked for it.
  useEffect(() => {
    if (stage.kind !== 'signedIn') return;
    const pending = pendingReturnOf(globalThis.location.search);
    if (pending === null) return;
    void runPending(pending, locale).then(() =>
      globalThis.location.assign(pending.next)
    );
  }, [stage.kind, locale]);

  // FC 103 T1.1: the same way as the account menu; the listener above reads the new address.
  const navigate = (next: AccountView) => {
    navigateAccount(accountPath(area, next));
    recheck();
  };

  return (
    <div ref={box} className="flex flex-col gap-6">
      {stage.kind === 'signIn' && (
        <>
          {stage.evicted && (
            <ActionNotice
              tone="error"
              message={messages.sessionExpired.notice}
              dismissLabel={messages.sessionExpired.dismiss}
              onDismiss={() => setStage(signedOut())}
            />
          )}
          {/* FC 053: with a session hint the form stays out of sight and this grey shape takes
              its place until the API confirms the session (or says there is none). */}
          <SessionSkeleton
            text={messages.sessionLoading}
            greeting={
              cached === null
                ? undefined
                : fill(messages.dashboard.greeting, { name: cached.firstName })
            }
          />
          <div data-visitor-prerender="" className="contents">
            <SignInForm
              messages={messages}
              initialEmail={stage.email}
              notice={stage.notice}
              onDismissNotice={() => setStage({ ...stage, notice: null })}
              onChallenge={(challenge) =>
                setStage({ kind: 'code', ...challenge })
              }
              onSignedIn={() => void loadSession()}
              onRegister={() => setStage({ kind: 'register' })}
              onForgot={(email) => setStage({ kind: 'forgot', email })}
            />
          </div>
        </>
      )}
      {stage.kind === 'forgot' && (
        <ForgotForm
          messages={messages}
          initialEmail={stage.email}
          notice={stage.notice}
          onSignIn={() => setStage(signedOut())}
        />
      )}
      {stage.kind === 'reset' && (
        <ResetForm
          messages={messages}
          token={stage.token}
          invite={stage.invite}
          onDone={(email) =>
            setStage(
              signedOut({
                tone: 'success',
                text: fill(messages.reset.done, { email }),
              })
            )
          }
          onForgot={() => setStage({ kind: 'forgot', email: '' })}
        />
      )}
      {stage.kind === 'register' && (
        <RegisterForm
          messages={messages}
          locale={locale}
          onRegistered={(email) =>
            setStage({
              kind: 'signIn',
              email,
              notice: {
                tone: 'success',
                text: fill(messages.register.accepted, { email }),
              },
            })
          }
          onSignIn={() => setStage(signedOut())}
        />
      )}
      {stage.kind === 'code' && (
        <CodeForm
          messages={messages}
          challenge={stage}
          onSignedIn={() => void loadSession()}
          onEnroll={() =>
            setStage({ kind: 'enroll', challengeId: stage.challengeId })
          }
          onRestart={() => setStage(signedOut())}
        />
      )}
      {stage.kind === 'enroll' && (
        <EnrollForm
          messages={messages}
          challengeId={stage.challengeId}
          onConfirmed={(codes) => setStage({ kind: 'backup', codes })}
          onRestart={() => setStage(signedOut())}
        />
      )}
      {stage.kind === 'backup' && (
        <BackupCodes
          messages={messages}
          codes={stage.codes}
          onContinue={() => void loadSession()}
        />
      )}
      {stage.kind === 'signedIn' && (
        <Dashboard
          locale={locale}
          area={area}
          user={stage.user}
          view={view}
          texts={{ account: messages, methods }}
          onNavigate={navigate}
          onChanged={() => void loadSession()}
        />
      )}
    </div>
  );
}

/** The address of each section of the catalog, with the key of its texts. */
const CATALOG_CRUMBS = [
  ['marcas', 'brands'],
  ['tipos', 'types'],
  ['propiedades', 'facets'],
  ['productos', 'products'],
  ['publicar', 'publish'],
] as const;

/** The consoles whose crumb is the name of their card in «Administración». */
const CARD_CRUMBS: Partial<
  Record<AccountView['tab'], keyof Messages['account']['adminHub']['cards']>
> = {
  panel: 'orders',
  users: 'users',
  returns: 'returns',
  pos: 'pos',
  invoicing: 'invoices',
  shipping: 'shipping',
  inventory: 'inventory',
  pricing: 'pricing',
  'mail-templates': 'mailTemplates',
  locations: 'locations',
};

/** The consoles whose crumb is a short name of their own (`account.nav`). */
const NAV_CRUMBS: Partial<
  Record<AccountView['tab'], keyof Messages['account']['nav']>
> = {
  crm: 'crm',
  campaigns: 'campaigns',
  retention: 'retention',
  operations: 'operations',
};

/**
 * The name of the last step of the breadcrumb: the section, or the console under «Administración».
 */
function crumbOf(view: AccountView, texts: Messages['account']): string {
  const cards = texts.adminHub.cards;
  const card = CARD_CRUMBS[view.tab];
  if (card !== undefined) return cards[card].name;
  const nav = NAV_CRUMBS[view.tab];
  if (nav !== undefined) return texts.nav[nav];
  if (view.tab === 'fiscal') return texts.fiscal.title;
  if (view.tab === 'catalog') {
    // FC 078: the centre is «Productos»; inside it, each section says its own name.
    const section = CATALOG_CRUMBS.find(
      ([address]) => address === view.section
    );
    return section
      ? texts.catalog.center[section[1]].crumb
      : cards.products.name;
  }
  // The tables above took every console; what is left are the sections of the account itself.
  return texts.dashboard[view.tab as keyof Messages['account']['dashboard']];
}

/**
 * The trail of the signed-in area (FC 047 T2.5, FC 078): «Mi cuenta», «Administración» above a
 * console, «Productos» above a section of the catalog, and where one is. Every step but the last
 * changes the view without loading a page.
 */
function trailOf(
  view: AccountView,
  texts: Messages['account'],
  area: string,
  underAdmin: boolean,
  onNavigate: (view: AccountView) => void
) {
  const step = (label: string, tab: AccountView['tab']) => {
    const target = { tab, orderNumber: null };
    return {
      label,
      href: accountPath(area, target),
      onSelect: () => onNavigate(target),
    };
  };
  const insideCatalog = view.tab === 'catalog' && Boolean(view.section);
  return [
    step(texts.title, 'orders'),
    ...(underAdmin ? [step(texts.dashboard.admin, 'admin')] : []),
    ...(insideCatalog
      ? [step(texts.adminHub.cards.products.name, 'catalog')]
      : []),
    { label: crumbOf(view, texts) },
  ];
}

/**
 * The fixed «Modo de pruebas» badge of the panel (FC 099 F0, T2.2): asked only of an account with
 * `orders:read`, the permission of `GET /v1/admin/payments/health`, and shown only while the API
 * charges in sandbox, so nobody takes a rehearsal for a real sale. A failed reading shows nothing.
 *
 * @param texts - `account.sandboxBadge` texts.
 */
function SandboxBadge({
  texts,
}: Readonly<{ texts: Messages['account']['sandboxBadge'] }>) {
  const [sandbox, setSandbox] = useState(false);
  useEffect(() => {
    let alive = true;
    void readPaymentsHealth().then((answer) => {
      if (alive) setSandbox(answer.ok && answer.data.mode === 'sandbox');
    });
    return () => {
      alive = false;
    };
  }, []);
  if (!sandbox) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 self-start rounded-lg border-2 border-amber-700 bg-amber-50 px-3 py-1">
      <strong>{texts.label}</strong>
      <span className="text-sm">{texts.hint}</span>
    </p>
  );
}

/**
 * The signed-in area (FC 047 T2.5): where the person is, and the open list or order. The sections
 * themselves, with sign-out and the language, live in the account menu of the header, so the area
 * has no navigation of its own; it only says where you are: the greeting, and a breadcrumb
 * («Mi cuenta › section») whose first step returns to the orders.
 */
function Dashboard({
  locale,
  area,
  user,
  view,
  texts,
  onNavigate,
  onChanged,
}: Readonly<{
  locale: Locale;
  area: string;
  user: MeResponse;
  view: AccountView;
  texts: { account: Messages['account']; methods: AccountAppProps['methods'] };
  onNavigate: (view: AccountView) => void;
  onChanged: () => void;
}>) {
  const { dashboard } = texts.account;
  // A tab opens only with its permission or role; the API would refuse it anyway.
  const tab = canOpen(user, view.tab) ? view.tab : 'orders';
  // A console is a step under «Administración» (FC 052): «Mi cuenta › Administración › Catálogo».
  const underAdmin =
    tab === 'panel' ||
    tab === 'catalog' ||
    tab === 'users' ||
    tab === 'returns' ||
    tab === 'pos' ||
    tab === 'invoicing' ||
    tab === 'inventory' ||
    tab === 'pricing' ||
    tab === 'crm' ||
    tab === 'campaigns' ||
    tab === 'retention' ||
    tab === 'mail-templates' ||
    tab === 'operations' ||
    tab === 'locations' ||
    tab === 'shipping';
  const scope = tab === 'panel' ? 'admin' : 'account';
  const isOrders = tab === 'orders' || tab === 'panel';
  const open = (orderNumber: string | null) => onNavigate({ tab, orderNumber });
  // Kept here, so going back from an order returns to the tab it was opened from.
  const [ownTab, setOwnTab] = useState<'orders' | 'returns'>('orders');
  const listProps = {
    locale,
    texts,
    hrefOf: (orderNumber: string) => accountPath(area, { tab, orderNumber }),
    onOpen: open,
  };
  // FC 103 T2.2: while the person reads, the consoles this session may open arrive one by one, so
  // the next one opens at once; a buyer fetches none of the staff's.
  useEffect(() => preloadWhenIdle(user, CONSOLE_CHUNKS), [user]);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Breadcrumbs
          label={dashboard.breadcrumb}
          steps={trailOf(
            { ...view, tab },
            texts.account,
            area,
            underAdmin,
            onNavigate
          )}
        />
        <p className="text-xl font-semibold">
          {fill(dashboard.greeting, { name: user.fullName })}
        </p>
        {user.permissions.includes('orders:read') && (
          <SandboxBadge texts={texts.account.sandboxBadge} />
        )}
      </div>
      {tab === 'profile' && (
        // The sections of «Mi información» with an address of their own (FC 077, FC 079, FC 080).
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {(
            [
              ['fiscal', texts.account.fiscal.title],
              ['security', texts.account.security.title],
              ['privacy', texts.account.privacy.title],
            ] as const
          ).map(([section, label]) => {
            const target = { tab: section, orderNumber: null };
            return (
              <a
                key={section}
                href={accountPath(area, target)}
                onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                  event.preventDefault();
                  onNavigate(target);
                }}
                className="tap-target underline underline-offset-4"
              >
                {label}
              </a>
            );
          })}
        </div>
      )}
      {tab === 'wishlist' && (
        <AccountWishlist texts={texts.account.wishlist} locale={locale} />
      )}
      {tab === 'reviews' && (
        <AccountReviews
          texts={texts.account.reviews}
          exampleLabel={texts.account.exampleLabel}
          locale={locale}
          canModerate={canOpen(user, 'moderation')}
        />
      )}
      {tab === 'security' && (
        <AccountSecurity messages={texts.account} locale={locale} user={user} />
      )}
      {tab === 'privacy' && (
        <AccountPrivacy
          messages={texts.account}
          locale={locale}
          area={area}
          onNavigate={onNavigate}
        />
      )}
      {tab === 'fiscal' && (
        <AccountFiscalProfile
          texts={texts.account.fiscal}
          exampleLabel={texts.account.exampleLabel}
        />
      )}
      {tab === 'invoicing' && (
        <AccountInvoicesConsole
          texts={texts.account.invoicing}
          pager={texts.account.cursorPager}
          fiscal={texts.account.fiscal}
          exampleLabel={texts.account.exampleLabel}
          locale={locale}
          canUpload={user.permissions.includes('invoices:upload')}
          canRequest={user.permissions.includes('invoices:request')}
        />
      )}
      {tab === 'profile' && (
        <AccountProfileAddresses
          user={user}
          messages={texts.account}
          locale={locale}
          onChanged={onChanged}
        />
      )}
      {tab === 'payment-methods' && (
        <AccountPaymentMethods messages={texts.account} locale={locale} />
      )}
      {tab === 'admin' && (
        <AccountAdminHub
          user={user}
          area={area}
          texts={texts.account.adminHub}
          onNavigate={onNavigate}
          onPreload={(section) =>
            void preloadConsole(user, section, CONSOLE_CHUNKS)
          }
        />
      )}
      {tab === 'catalog' && (
        <CatalogConsole
          texts={texts.account.catalog}
          locale={locale}
          open={view.section ?? null}
          pager={texts.account.cursorPager}
          inventoryHref={
            canOpen(user, 'inventory')
              ? accountPath(area, { tab: 'inventory', orderNumber: null })
              : null
          }
          hrefOf={(section) =>
            accountPath(area, { tab: 'catalog', orderNumber: null, section })
          }
          onOpen={(section) =>
            onNavigate({ tab: 'catalog', orderNumber: null, section })
          }
        />
      )}
      {tab === 'users' && (
        <AccountUsersConsole texts={texts.account.users} session={user} />
      )}
      {tab === 'pos' && (
        <AccountPosConsole
          texts={texts.account.pos}
          storeTexts={texts.account.locations.picker}
          locale={locale}
          canSell={user.permissions.includes('pos:sell')}
          canShift={user.permissions.includes('pos:shift')}
        />
      )}
      {tab === 'returns' && (
        <ReturnsConsole
          texts={texts.account.returns}
          storeTexts={texts.account.locations.picker}
          pager={texts.account.cursorPager}
          locale={locale}
          canPrepare={user.permissions.includes('returns:prepare')}
          canConfirm={user.permissions.includes('returns:confirm')}
        />
      )}
      {tab === 'inventory' && (
        <InventoryConsole
          texts={texts.account.inventory}
          storeTexts={texts.account.locations.picker}
          pager={texts.account.cursorPager}
          exampleLabel={texts.account.catalog.exampleLabel}
          loading={texts.account.catalog.loading}
          locale={locale}
          canWrite={user.permissions.includes('inventory:write')}
        />
      )}
      {tab === 'pricing' && (
        <PricingConsole
          texts={texts.account.pricing}
          disciplines={texts.account.catalog.products.disciplineNames}
          pager={texts.account.cursorPager}
          exampleLabel={texts.account.catalog.exampleLabel}
          loading={texts.account.catalog.loading}
          locale={locale}
          canWrite={user.permissions.includes('pricing:write')}
        />
      )}
      {tab === 'crm' && (
        <CrmConsole
          texts={texts.account.crm}
          pager={texts.account.cursorPager}
          statuses={texts.account.statuses}
          exampleLabel={texts.account.catalog.exampleLabel}
          locale={locale}
          canWrite={user.permissions.includes('crm:write')}
        />
      )}
      {tab === 'campaigns' && (
        <CampaignsConsole
          texts={texts.account.campaigns}
          segments={texts.account.crm.segments}
          pager={texts.account.cursorPager}
          exampleLabel={texts.account.catalog.exampleLabel}
          locale={locale}
          canWrite={user.permissions.includes('campaigns:write')}
        />
      )}
      {tab === 'retention' && (
        <RetentionConsole
          texts={texts.account.retention}
          exampleLabel={texts.account.catalog.exampleLabel}
          locale={locale}
        />
      )}
      {tab === 'mail-templates' && (
        <MailTemplatesConsole
          texts={texts.account.mailTemplates}
          exampleLabel={texts.account.catalog.exampleLabel}
          locale={locale}
        />
      )}
      {tab === 'operations' && (
        <OperationsConsole
          texts={texts.account.operations}
          exampleLabel={texts.account.catalog.exampleLabel}
          locale={locale}
          isOwner={isOwner(user)}
        />
      )}
      {tab === 'locations' && (
        <LocationsConsole
          texts={texts.account.locations}
          exampleLabel={texts.account.catalog.exampleLabel}
        />
      )}
      {tab === 'shipping' && (
        <ShippingAdminConsole texts={texts.account.shipping} locale={locale} />
      )}
      {isOrders && view.orderNumber && (
        <OrderDetailView
          scope={scope}
          orderNumber={view.orderNumber}
          email={user.email}
          locale={locale}
          texts={texts}
          backHref={accountPath(area, { tab, orderNumber: null })}
          onBack={() => open(null)}
          canManage={
            scope === 'admin' && user.permissions.includes('orders:manage')
          }
          canPrepareRefund={user.permissions.includes('returns:prepare')}
          canSellPos={user.permissions.includes('pos:sell')}
        />
      )}
      {tab === 'panel' && !view.orderNumber && (
        <OrderList {...listProps} key="admin" scope="admin" />
      )}
      {tab === 'orders' && !view.orderNumber && (
        // FC 134: the buyer's orders and returns, in one panel of two tabs.
        <section className="flex flex-col gap-4">
          <h2 className="text-2xl font-semibold">{dashboard.orders}</h2>
          <ConsoleTabs
            label={texts.account.buyerReturns.tabsLabel}
            prefix="own"
            tabs={[
              ['orders', texts.account.buyerReturns.ordersTab],
              ['returns', texts.account.buyerReturns.returnsTab],
            ]}
            open={ownTab}
            onOpen={setOwnTab}
          >
            {ownTab === 'orders' ? (
              <OrderList {...listProps} key="account" scope="account" />
            ) : (
              <BuyerReturnsList
                locale={locale}
                account={texts.account}
                hrefOf={listProps.hrefOf}
                onOpen={open}
              />
            )}
          </ConsoleTabs>
        </section>
      )}
    </div>
  );
}
