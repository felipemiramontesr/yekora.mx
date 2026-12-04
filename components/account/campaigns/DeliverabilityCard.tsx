'use client';

/**
 * The health of the sending domain (FC 088 T2.4): SPF, DKIM and DMARC as DNS answers them now,
 * each `ok`, `missing` or `error`. The domain is ready only when the three are ok; an error is
 * never shown as ok. DMARC with `p=none` is published, so it counts, with a note to tighten it.
 *
 * @module
 */
import { useEffect, useState } from 'react';
import type {
  Deliverability,
  MailAuthStatus,
} from '@/lib/account/campaignTypes';
import { readDeliverability } from '@/lib/api/campaignsClient';
import { fill } from '@/lib/catalog/format';
import { type CampaignWords, failureText } from './campaignsShared';

/** The diagnosis, why there is none, or that it is on its way. */
type View =
  | { kind: 'loading' }
  | { kind: 'failed'; text: string }
  | { kind: 'ready'; health: Deliverability };

/** The colour of each verdict. */
const TONE: Record<MailAuthStatus, string> = {
  ok: 'text-green-800',
  missing: 'text-amber-800',
  error: 'text-red-800',
};

/**
 * The card of SPF, DKIM and DMARC.
 *
 * @param words - The texts and the language of the page.
 */
export function DeliverabilityCard({
  words,
}: Readonly<{ words: CampaignWords }>) {
  const texts = words.texts.deliverability;
  const [view, setView] = useState<View>({ kind: 'loading' });

  useEffect(() => {
    let live = true;
    void readDeliverability().then((result) => {
      if (!live) return;
      setView(
        result.ok
          ? { kind: 'ready', health: result.data }
          : { kind: 'failed', text: failureText(words.texts, result.reason) }
      );
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <section
      aria-labelledby="campaigns-health"
      className="flex flex-col gap-2 rounded-lg border border-petroleo/20 p-4"
    >
      <h3 id="campaigns-health" className="text-lg font-semibold">
        {texts.title}
      </h3>
      {view.kind === 'loading' && (
        <output className="block">{texts.loading}</output>
      )}
      {view.kind === 'failed' && (
        <p role="alert" className="text-red-800">
          {view.text}
        </p>
      )}
      {view.kind === 'ready' && <Verdicts texts={texts} health={view.health} />}
    </section>
  );
}

/** The three records, whether the domain is ready, and the note on a monitoring DMARC. */
function Verdicts({
  texts,
  health,
}: Readonly<{
  texts: CampaignWords['texts']['deliverability'];
  health: Deliverability;
}>) {
  const records = [
    ['spf', health.spf.status],
    ['dkim', health.dkim.status],
    ['dmarc', health.dmarc.status],
  ] as const;
  return (
    <>
      <p className={health.ready ? 'text-green-800' : 'text-amber-800'}>
        {fill(health.ready ? texts.ready : texts.notReady, {
          domain: health.domain,
        })}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {records.map(([record, status]) => (
          <div key={record} className="contents">
            <dt className="font-semibold">{texts[record]}</dt>
            <dd className={TONE[status]}>{texts[status]}</dd>
          </div>
        ))}
      </dl>
      {health.dmarc.status === 'ok' && health.dmarc.policy === 'none' && (
        <p className="text-sm text-amber-800">{texts.dmarcNoneNote}</p>
      )}
    </>
  );
}
