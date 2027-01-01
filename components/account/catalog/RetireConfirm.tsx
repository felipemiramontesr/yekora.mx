'use client';

import { Archive, X } from 'lucide-react';
import { useState } from 'react';
import type { RetireCounts } from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import { Button } from '../../ui/Button';
import type { CatalogTexts } from './catalogTexts';

/**
 * What someone still counts on before a variant, or a whole family, is retired (FC 148 T1.4): the
 * units orders hold, those in every store and those travelling. They are accepted by a box, and the
 * API takes only these very counts: if any changed meanwhile it answers the new ones, which are
 * asked about again.
 *
 * @param texts - `account.catalog` texts.
 * @param name - What is retired.
 * @param counts - The units the API counted.
 * @param busy - Whether it is being retired.
 * @param onConfirm - Called once the counts were accepted.
 * @param onCancel - Called to leave it as it is.
 */
export function RetireConfirm({
  texts,
  name,
  counts,
  busy,
  onConfirm,
  onCancel,
}: Readonly<{
  texts: CatalogTexts;
  name: string;
  counts: RetireCounts;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}>) {
  const t = texts.families.retire;
  const [accepted, setAccepted] = useState(false);
  const title = fill(t.title, { name });
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 rounded-xl border-l-4 border-ocre bg-white p-4"
    >
      <h3 className="text-lg font-semibold">{title}</h3>
      <p>{t.intro}</p>
      <ul className="list-disc pl-6">
        <li>{fill(t.reserved, { n: String(counts.reservedUnits) })}</li>
        <li>{fill(t.stock, { n: String(counts.stockUnits) })}</li>
        <li>{fill(t.inTransit, { n: String(counts.inTransitUnits) })}</li>
      </ul>
      <p className="text-sm">{t.note}</p>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={accepted}
          onChange={() => setAccepted(!accepted)}
          className="size-6"
        />
        {t.accept}
      </label>
      <div className="flex flex-wrap gap-3">
        <Button
          icon={Archive}
          disabled={!accepted || busy}
          onClick={onConfirm}
          variant="danger"
        >
          {t.confirm}
        </Button>
        <Button icon={X} disabled={busy} onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </section>
  );
}
