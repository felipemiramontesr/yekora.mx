'use client';

/**
 * The page of the unsubscribe link of a campaign mail (FC 088 T0.2, T2.3): `/desuscribir/` and
 * `/en/unsubscribe/`. Opening it changes nothing: it reads the token of the link in the browser,
 * takes it out of the address bar at once (so it is not left in the history or shared by copying
 * the address), and only a click on «Confirmar» sends it, by POST. A link that is incomplete,
 * forged or expired leads to the preferences in «Mi cuenta › Privacidad», where the person can
 * change them with a session.
 *
 * Mail clients that honour RFC 8058 never come here: they POST to the API directly from the
 * `List-Unsubscribe` header.
 *
 * @module
 */
import { MailX } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { accountPath } from '@/lib/account/accountPaths';
import {
  unsubscribeByToken,
  unsubscribeStockAlertsByToken,
} from '@/lib/api/campaignsClient';
import { routeFor } from '@/lib/routes';
import { Button } from '../ui/Button';

/** Where the page stands. */
type Step =
  | 'reading'
  | 'missing'
  | 'ready'
  | 'working'
  | 'done'
  | 'invalid'
  | 'unavailable';

/** Props of {@link UnsubscribeView}. */
interface UnsubscribeViewProps {
  /** `unsubscribe` texts. */
  texts: Messages['unsubscribe'];
  /** Language of the page. */
  locale: Locale;
}

/**
 * The unsubscribe page.
 *
 * @param texts - `unsubscribe` texts.
 * @param locale - Language of the page.
 */
export function UnsubscribeView({
  texts,
  locale,
}: Readonly<UnsubscribeViewProps>) {
  const [step, setStep] = useState<Step>('reading');
  const [token, setToken] = useState('');
  // FC 093: the mail of the stock alerts links here with `kind=stock-alerts` and its own token.
  const [alerts, setAlerts] = useState(false);

  useEffect(() => {
    const query = new URLSearchParams(globalThis.location.search);
    const found = query.get('token');
    setAlerts(query.get('kind') === 'stock-alerts');
    // The token leaves the address bar before anything else happens.
    globalThis.history.replaceState(null, '', globalThis.location.pathname);
    setToken(found ?? '');
    setStep(found ? 'ready' : 'missing');
  }, []);

  const confirm = () => {
    setStep('working');
    const send = alerts ? unsubscribeStockAlertsByToken : unsubscribeByToken;
    void send(token).then((result) => {
      if (result.ok) setStep('done');
      else
        setStep(result.reason === 'invalid_token' ? 'invalid' : 'unavailable');
    });
  };

  const privacy = accountPath(routeFor('account', locale), {
    tab: alerts ? 'wishlist' : 'privacy',
    orderNumber: null,
    section: null,
  });
  const words = alerts ? { ...texts, ...texts.alerts } : texts;
  const lost = step === 'missing' || step === 'invalid';
  const canConfirm =
    step === 'ready' || step === 'working' || step === 'unavailable';

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-16">
      <h1 className="text-4xl font-semibold">{words.title}</h1>
      <p>{words.intro}</p>
      {step === 'done' && <output className="block">{words.done}</output>}
      {step === 'missing' && <p role="alert">{words.missingToken}</p>}
      {step === 'invalid' && <p role="alert">{words.invalidToken}</p>}
      {step === 'unavailable' && (
        <p role="alert" className="text-red-800">
          {texts.unavailable}
        </p>
      )}
      {canConfirm && (
        <Button
          icon={MailX}
          type="button"
          disabled={step === 'working'}
          aria-busy={step === 'working'}
          onClick={confirm}
          variant="primary"
          className="self-start"
        >
          {step === 'working' ? words.working : words.confirm}
        </Button>
      )}
      <div className="flex flex-wrap gap-4">
        {lost && (
          <Link href={privacy} className="underline">
            {words.privacyLink}
          </Link>
        )}
        <Link href={routeFor('home', locale)} className="underline">
          {texts.backHome}
        </Link>
      </div>
    </div>
  );
}
