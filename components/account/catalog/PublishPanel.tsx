'use client';

import { Rocket } from 'lucide-react';
import { useState } from 'react';
import { publishCatalog } from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { Button } from '../../ui/Button';

/**
 * «Publicar cambios» (FC 029 T2.5): explains that the store shows catalog changes only after a
 * publication, and asks the API to rebuild it. The answer says when it was requested; the
 * rebuild itself takes 15 to 20 minutes, through every gate of the pipeline. While it is asked the
 * panel says so (FC 100 F2).
 *
 * @param texts - `account.catalog` texts.
 */
export function PublishPanel({ texts }: Readonly<{ texts: CatalogTexts }>) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<NoticeState>(null);

  async function publish() {
    setBusy(true);
    setNote({ tone: 'pending', text: texts.publish.publishingNotice });
    const result = await publishCatalog();
    setBusy(false);
    setNote(
      result.ok
        ? {
            tone: 'success',
            text: fill(texts.publish.requested, {
              time: new Date(result.data.requestedAt).toLocaleTimeString(
                undefined,
                { hour: '2-digit', minute: '2-digit' }
              ),
            }),
          }
        : { tone: 'error', text: catalogFailureText(texts, result.reason) }
    );
  }

  return (
    <section className="flex max-w-2xl flex-col gap-4">
      <h2 className="text-xl font-semibold">{texts.publish.title}</h2>
      <p>{texts.publish.explain}</p>
      <Button
        icon={Rocket}
        type="button"
        disabled={busy}
        onClick={() => void publish()}
        variant="primary"
        className="self-start"
      >
        {busy ? texts.publish.publishing : texts.publish.button}
      </Button>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
    </section>
  );
}
