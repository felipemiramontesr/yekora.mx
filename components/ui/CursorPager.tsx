/**
 * The pages of a list that moves by cursor (FC 084): the API says only where the next page
 * starts, so the way back is the cursors already walked.
 *
 * @module
 */
import { useState } from 'react';
import { fill } from '@/lib/catalog/format';

/** Where a list stands: the cursor of the open page and how to move. */
export interface CursorStack {
  /** The cursor of the open page; none for the first one. */
  cursor: string | undefined;
  /** The number of the open page, from 1. */
  page: number;
  /** Opens the page the API said comes next. */
  forward: (cursor: string) => void;
  /** Opens the previous page. */
  back: () => void;
  /** Returns to the first page, after the filters change. */
  reset: () => void;
}

/** The cursors walked so far. */
export function useCursorStack(): CursorStack {
  const [walked, setWalked] = useState<readonly string[]>([]);
  return {
    cursor: walked.at(-1),
    page: walked.length + 1,
    forward: (cursor) => setWalked([...walked, cursor]),
    back: () => setWalked(walked.slice(0, -1)),
    reset: () => setWalked([]),
  };
}

/** The words of the pager (`account.cursorPager`). */
interface PagerTexts {
  /** «Página {page}». */
  pageNumber: string;
  /** «Anterior». */
  previous: string;
  /** «Siguiente». */
  next: string;
}

/**
 * «Anterior», «Página n» and «Siguiente». Nothing is drawn for a list that fits in one page.
 *
 * @param texts - `account.cursorPager` texts.
 * @param stack - Where the list stands.
 * @param nextCursor - Where the next page starts, or null on the last one.
 */
export function CursorPager({
  texts,
  stack,
  nextCursor,
}: Readonly<{
  texts: PagerTexts;
  stack: CursorStack;
  nextCursor: string | null;
}>) {
  if (stack.page === 1 && nextCursor === null) return null;
  const button =
    'tap-target rounded-lg border border-petroleo/40 px-4 disabled:opacity-50';
  const label = fill(texts.pageNumber, { page: stack.page });
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={stack.page === 1}
        onClick={stack.back}
        className={button}
      >
        {texts.previous}
      </button>
      <span>{label}</span>
      <button
        type="button"
        disabled={nextCursor === null}
        onClick={() => nextCursor !== null && stack.forward(nextCursor)}
        className={button}
      >
        {texts.next}
      </button>
    </nav>
  );
}
