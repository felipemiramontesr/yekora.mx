/**
 * The pages of a list that moves by cursor (FC 084): the API says only where the next page
 * starts, so the way back is the cursors already walked.
 *
 * @module
 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { fill } from '@/lib/catalog/format';
import { Button } from './Button';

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
  /** What the list says when its search stopped at the cap before filling the page (FC 105 T1.4). */
  partial: string;
  /** The name of «Siguiente» while a search is partial: it goes on searching. */
  keepSearching: string;
}

/**
 * «Anterior», «Página n» and «Siguiente». Nothing is drawn for a list that fits in one page. When
 * a search stopped at its cap (FC 105 T1.4) the pager says so, and «Siguiente» reads «Seguir
 * buscando»: it goes on from the last row read.
 *
 * @param texts - `account.cursorPager` texts.
 * @param stack - Where the list stands.
 * @param nextCursor - Where the next page starts, or null on the last one.
 * @param truncated - The search of this page stopped at its cap.
 */
export function CursorPager({
  texts,
  stack,
  nextCursor,
  truncated = false,
}: Readonly<{
  texts: PagerTexts;
  stack: CursorStack;
  nextCursor: string | null;
  truncated?: boolean;
}>) {
  if (stack.page === 1 && nextCursor === null) return null;
  const label = fill(texts.pageNumber, { page: stack.page });
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-3">
      {truncated && (
        <output className="basis-full text-petroleo/80">{texts.partial}</output>
      )}
      <Button
        icon={ChevronLeft}
        type="button"
        disabled={stack.page === 1}
        onClick={stack.back}
        variant="secondary"
      >
        {texts.previous}
      </Button>
      <span>{label}</span>
      <Button
        icon={ChevronRight}
        type="button"
        disabled={nextCursor === null}
        onClick={() => nextCursor !== null && stack.forward(nextCursor)}
        variant="secondary"
      >
        {truncated ? texts.keepSearching : texts.next}
      </Button>
    </nav>
  );
}
