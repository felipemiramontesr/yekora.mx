'use client';

import { Rocket } from 'lucide-react';
import type { Locale } from '@/app/i18n';
import { NoticeSlot } from '../../ui/ActionNotice';
import { Button } from '../../ui/Button';
import { PublishState } from './CatalogPublishBar';
import type { CatalogTexts } from './catalogTexts';
import type { Publication } from './usePublishStatus';

/**
 * «Publicar cambios» (FC 029 T2.5, FC 116, FC 130): that changes go out by themselves, what is live without it, how to
 * prepare a product without showing it, and the real state of the publication as the server works
 * it out. While that state cannot be read, the store may still be published: the API has the last
 * word.
 *
 * @param texts - `account.catalog` texts.
 * @param publication - The state every screen of the catalog shares.
 * @param locale - Language of the page, for the hour.
 */
export function PublishPanel({
  texts,
  publication,
  locale,
}: Readonly<{
  texts: CatalogTexts;
  publication: Publication;
  locale: Locale;
}>) {
  const t = texts.publish;
  const { status, busy, note, clearNote, publish } = publication;
  // The API answers no reason only when it has no way to GitHub at all.
  const unconfigured =
    status?.state === 'unavailable' && status.failureReason === null;
  const unknown = status === null || status.state === 'unavailable';
  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <h2 className="text-xl font-semibold">{t.title}</h2>
      <p>{t.explain}</p>
      <ul className="list-disc pl-5">
        <li>{t.livePrices}</li>
        <li>{t.prepare}</li>
      </ul>
      {unconfigured && <p>{texts.errors.CAT_PUBLISH_UNAVAILABLE}</p>}
      {status && !unconfigured && (
        <PublishState
          texts={texts}
          publication={publication}
          status={status}
          locale={locale}
        />
      )}
      {unknown && !unconfigured && (
        <Button
          icon={Rocket}
          type="button"
          disabled={busy}
          onClick={() => void publish()}
          variant="primary"
          className="self-start"
        >
          {busy ? t.publishing : t.button}
        </Button>
      )}
      {status === null && (
        <NoticeSlot
          notice={note}
          dismissLabel={texts.dismiss}
          onDismiss={clearNote}
        />
      )}
    </section>
  );
}
