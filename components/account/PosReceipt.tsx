'use client';

import { Printer, Receipt as ReceiptIcon } from 'lucide-react';
import { useId, useState } from 'react';
import type { Messages } from '@/app/i18n';
import { type PosFailure, readReceipt } from '@/lib/api/posClient';
import { fill } from '@/lib/catalog/format';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';

/** `account.pos` texts. */
type PosTexts = Messages['account']['pos'];

/** The widths of thermal paper, in millimetres. */
const WIDTHS = [80, 58] as const;

/**
 * The message of a refusal of the counter: the screen names each code; anything else is generic.
 *
 * @param texts - `account.pos` texts.
 * @param reason - Why the API or the network said no.
 * @returns What to show.
 */
export function posFailureText(texts: PosTexts, reason: PosFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof PosTexts['errors']]
    : texts.errors.unknown;
}

/**
 * The thermal receipt of a counter sale, asked for when it is wanted and printed alone on the paper.
 * The till shows it right after the sale; the detail of the order shows it again later, marked
 * «REIMPRESION» and on either width of paper (FC 145).
 *
 * @param texts - `account.pos` texts.
 * @param orderNumber - The sale.
 * @param reprint - It is shown again after the sale.
 */
export function PosReceipt({
  texts,
  orderNumber,
  reprint = false,
}: Readonly<{ texts: PosTexts; orderNumber: string; reprint?: boolean }>) {
  const id = useId();
  const [lines, setLines] = useState<string[] | null>(null);
  const [width, setWidth] = useState<80 | 58>(80);
  const [note, setNote] = useState<NoticeState>(null);

  async function show(widthMm: 80 | 58) {
    const result = await readReceipt(orderNumber, widthMm, reprint);
    if (!result.ok) {
      setNote({ tone: 'error', text: posFailureText(texts, result.reason) });
      return;
    }
    setNote(null);
    setWidth(widthMm);
    setLines(result.data.lines);
  }

  return (
    <div className="flex flex-col gap-3">
      {note && (
        <ActionNotice
          tone={note.tone}
          message={note.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
          autoDismissMs={null}
        />
      )}
      {lines === null ? (
        <Button
          icon={ReceiptIcon}
          type="button"
          onClick={() => void show(width)}
          variant="secondary"
          className="self-start"
        >
          {texts.showReceipt}
        </Button>
      ) : (
        <>
          {reprint && (
            <Field
              id={`${id}-width`}
              label={texts.paperWidth}
              {...texts.fields.paperWidth}
              exampleLabel={texts.exampleLabel}
            >
              {(control) => (
                <select
                  {...control}
                  className="min-h-11 self-start rounded-md border border-petroleo/30 bg-white px-3"
                  value={width}
                  onChange={(event) =>
                    void show(event.target.value === '58' ? 58 : 80)
                  }
                >
                  {WIDTHS.map((mm) => (
                    <option key={mm} value={mm}>
                      {fill(texts.paper, { width: mm })}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          <pre
            data-print-document
            className="overflow-x-auto bg-white p-3 text-xs"
          >
            {lines.join('\n')}
          </pre>
          <Button
            icon={Printer}
            type="button"
            onClick={() => globalThis.print()}
            variant="secondary"
            className="self-start"
          >
            {reprint ? texts.reprint : texts.print}
          </Button>
        </>
      )}
    </div>
  );
}
