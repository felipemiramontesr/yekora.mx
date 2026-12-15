/**
 * The search of what SQL cannot read (FC 105 T1.4, `EncryptedBatchScanGate(M, B)`): a name, an
 * e-mail, a phone or a legal name that a list shows but the database keeps encrypted. The list
 * reads its rows in their keyset order, batch by batch, decrypts in memory only what it shows, and
 * keeps the rows that match, until the page is full (M), the table ends, or it has read
 * {@link SCAN_CAP_ROWS} rows in this request (B).
 *
 * At the cap the page goes back with what it found, `truncated: true` and the cursor of the last
 * row read, so the person can go on searching from there. Nothing decrypted is kept, logged or
 * sent beyond the rows the list already shows to whoever may read it.
 *
 * @module
 */

/** The most rows one request reads while it searches what SQL cannot read (T1.4, B). */
const SCAN_CAP_ROWS = 2000;

/** Rows per read while a list scans. */
const SCAN_BATCH = 200;

/** What the scan does next (T1.4). */
type ScanStep =
  | 'RETURN_COMPLETE_PAGE'
  | 'RETURN_PARTIAL_TRUNCATED'
  | 'FETCH_NEXT_KEYSET_BATCH';

/**
 * The gate of the scan (T1.4), M then B.
 *
 * @param state - Matches so far, the page size, whether the table ended and rows read so far.
 * @returns What to do next.
 */
function judgeScan(state: {
  matched: number;
  limit: number;
  eof: boolean;
  scanned: number;
}): ScanStep {
  const missing = state.matched < state.limit && !state.eof;
  if (!missing) return 'RETURN_COMPLETE_PAGE';
  return state.scanned < SCAN_CAP_ROWS
    ? 'FETCH_NEXT_KEYSET_BATCH'
    : 'RETURN_PARTIAL_TRUNCATED';
}

/** The page a scan found. */
interface ScanPage<Row> {
  /** The matching rows, at most `limit`. */
  rows: Row[];
  /** The last row read, to continue from: the last match of a full page, or the last row read at the cap. */
  last: Row | null;
  /** Whether there may be more matches after `last`. */
  hasMore: boolean;
  /** The cap stopped the scan before the page was full (T1.4). */
  truncated: boolean;
}

/** How a list reads one batch and judges one row. */
interface ScanSource<Row, Key> {
  /** Up to `size` rows after `after` (null: from the start), in the list's keyset order. */
  read: (after: Key | null, size: number) => Promise<Row[]>;
  /** The keyset key of a row. */
  keyOf: (row: Row) => Key;
  /** Whether a row holds the search, decrypting in memory what the list shows. */
  matches: (row: Row) => boolean;
}

/** Where a scan stands between two reads. */
interface ScanState<Row, Key> {
  rows: Row[];
  after: Key | null;
  scanned: number;
  eof: boolean;
  lastRead: Row | null;
}

/**
 * Reads one batch and judges its rows, stopping inside it once the page is full.
 *
 * @param source - How to read a batch and judge a row.
 * @param state - Where the scan stands.
 * @param limit - The page size.
 * @param batch - Rows per read.
 * @returns Where the scan stands after the batch.
 */
async function readBatch<Row, Key>(
  source: ScanSource<Row, Key>,
  state: ScanState<Row, Key>,
  limit: number,
  batch: number
): Promise<ScanState<Row, Key>> {
  const size = Math.min(batch, SCAN_CAP_ROWS - state.scanned);
  const read = await source.read(state.after, size);
  const next = { ...state, rows: [...state.rows] };
  for (const row of read) {
    next.scanned += 1;
    next.lastRead = row;
    next.after = source.keyOf(row);
    if (source.matches(row)) next.rows.push(row);
    if (next.rows.length === limit) break;
  }
  // A short batch is the end, unless the page filled inside it.
  next.eof = read.length < size && next.rows.length < limit;
  return next;
}

/**
 * Goes on reading batches while the gate asks for one (T1.4): each read waits for the one before,
 * as the next batch starts where it ended.
 *
 * @param source - How to read a batch and judge a row.
 * @param state - Where the scan stands.
 * @param limit - The page size.
 * @param batch - Rows per read.
 * @returns Where the scan stopped and why.
 */
async function scanFrom<Row, Key>(
  source: ScanSource<Row, Key>,
  state: ScanState<Row, Key>,
  limit: number,
  batch: number
): Promise<{ state: ScanState<Row, Key>; step: ScanStep }> {
  const step = judgeScan({
    matched: state.rows.length,
    limit,
    eof: state.eof,
    scanned: state.scanned,
  });
  if (step !== 'FETCH_NEXT_KEYSET_BATCH') return { state, step };
  return scanFrom(
    source,
    await readBatch(source, state, limit, batch),
    limit,
    batch
  );
}

/**
 * Scans a list for rows that hold the search (T1.4), batch by batch in keyset order, never past
 * {@link SCAN_CAP_ROWS} rows in one request.
 *
 * @param source - How to read a batch and judge a row.
 * @param start - The cursor the request carried, or null.
 * @param limit - The page size.
 * @param batch - Rows per read; the cap is never exceeded.
 * @returns The matches, where to continue, and whether the cap cut the scan.
 */
export async function scanPage<Row, Key>(
  source: ScanSource<Row, Key>,
  start: Key | null,
  limit: number,
  batch = SCAN_BATCH
): Promise<ScanPage<Row>> {
  const { state, step } = await scanFrom(
    source,
    { rows: [], after: start, scanned: 0, eof: false, lastRead: null },
    limit,
    batch
  );
  if (step === 'RETURN_PARTIAL_TRUNCATED') {
    return {
      rows: state.rows,
      last: state.lastRead,
      hasMore: true,
      truncated: true,
    };
  }
  const full = state.rows.length === limit;
  return {
    rows: state.rows,
    last: full ? (state.rows.at(-1) as Row) : null,
    hasMore: full,
    truncated: false,
  };
}
