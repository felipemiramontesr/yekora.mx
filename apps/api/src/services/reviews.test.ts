/**
 * FC 094 F1 evidence of the reviews on the database: what each write judges and keeps, what each
 * list reads, and what a moderation traces (one by one, or in a batch of FC 125). The statements are answered by their opening, so the
 * real gates and services run unchanged.
 */
import { describe, expect, it } from 'vitest';
import type { Db, TxQuery } from './db';
import {
  bulkApproveReviews,
  createReview,
  editReview,
  listOwnReviews,
  moderateReview,
  ownReviews,
  productReviewBlock,
  publishedReviews,
  recentReviews,
  reviewQueue,
} from './reviews';

const USER = 'c0000000-0000-4000-8000-000000000003';
const MOD = 'c0000000-0000-4000-8000-0000000000aa';
const WHEN = new Date('2026-12-07T10:00:00Z');
const GOOD = { rating: 5, title: 'Muy buena', body: 'Cumple lo que promete' };

/** A transaction that answers by the opening of each statement and records all of them. */
function fake(answers: Record<string, unknown> = {}) {
  const sql: { text: string; params: readonly unknown[] }[] = [];
  const tx: TxQuery = {
    async query<R>(text: string, params: readonly unknown[] = []) {
      sql.push({ text, params });
      const key = Object.keys(answers).find((opening) =>
        text.startsWith(opening)
      );
      return (key === undefined ? [] : answers[key]) as R[];
    },
  };
  const ran = (opening: string) =>
    sql.filter(({ text }) => text.startsWith(opening));
  return { tx, db: tx as unknown as Db, sql, ran };
}

const LINE = (over: Record<string, unknown> = {}) => ({
  product_id: 7,
  owner: USER,
  status: 'DELIVERED',
  refunded: 0,
  reviewed: 0,
  ...over,
});
const ACCOUNT = { full_name: 'Ana Karen Flores', preferred_locale: 'es-MX' };

describe('writing a review (T1.1, T2.2)', () => {
  it('keeps a delivered, not refunded line of the account, as «Ana F.» and waiting', async () => {
    const { tx, ran } = fake({
      'SELECT full_name': [ACCOUNT],
      'SELECT oi.product_id': [LINE()],
      'INSERT INTO product_reviews': { insertId: 41 },
    });
    expect(
      await createReview(tx, { ...GOOD, userId: USER, orderItemId: 5 })
    ).toEqual({ id: 41, status: 'PENDING' });
    expect(ran('SELECT full_name')[0].text).toContain('FOR UPDATE');
    expect(ran('INSERT INTO product_reviews')[0].params).toEqual([
      7,
      5,
      USER,
      5,
      'Muy buena',
      'Cumple lo que promete',
      'Ana F.',
      'es-MX',
    ]);
  });

  it('writes the language of the account, and none of its name when the account is not found', async () => {
    const english = fake({
      'SELECT full_name': [{ full_name: 'Bob Lee', preferred_locale: 'en' }],
      'SELECT oi.product_id': [LINE()],
      'INSERT INTO product_reviews': { insertId: 42 },
    });
    await createReview(english.tx, { ...GOOD, userId: USER, orderItemId: 5 });
    expect(
      english.ran('INSERT INTO product_reviews')[0].params.slice(6)
    ).toEqual(['Bob L.', 'en']);
    const nobody = fake({
      'SELECT oi.product_id': [LINE()],
      'INSERT INTO product_reviews': { insertId: 43 },
    });
    await createReview(nobody.tx, { ...GOOD, userId: USER, orderItemId: 5 });
    expect(
      nobody.ran('INSERT INTO product_reviews')[0].params.slice(6)
    ).toEqual(['', 'es-MX']);
  });

  it.each([
    [{ owner: 'someone-else' }, 'REVIEW_ORDER_NOT_OWNED'],
    [{ status: 'SHIPPED' }, 'REVIEW_ORDER_NOT_DELIVERED'],
    [{ refunded: 1 }, 'REVIEW_LINE_REFUNDED'],
    [{ reviewed: 1 }, 'REVIEW_PRODUCT_ALREADY_REVIEWED'],
  ])('refuses %j with %s and writes nothing', async (over, code) => {
    const { tx, ran } = fake({
      'SELECT full_name': [ACCOUNT],
      'SELECT oi.product_id': [LINE(over)],
    });
    expect(
      await createReview(tx, { ...GOOD, userId: USER, orderItemId: 5 })
    ).toBe(code);
    expect(ran('INSERT')).toEqual([]);
  });

  it('says a line that does not exist is not the account’s', async () => {
    const { tx } = fake({ 'SELECT full_name': [ACCOUNT] });
    expect(
      await createReview(tx, { ...GOOD, userId: USER, orderItemId: 999 })
    ).toBe('REVIEW_ORDER_NOT_OWNED');
  });

  it('judges the text before touching the database', async () => {
    const { tx, sql } = fake();
    expect(
      await createReview(tx, {
        ...GOOD,
        title: 'ab',
        userId: USER,
        orderItemId: 5,
      })
    ).toBe('REVIEW_TEXT_LENGTH');
    expect(
      await createReview(tx, {
        ...GOOD,
        body: 'mira www.sitio.example ahora',
        userId: USER,
        orderItemId: 5,
      })
    ).toBe('REVIEW_TEXT_NOT_PLAIN');
    expect(sql).toEqual([]);
  });
});

describe('editing a review (T2.4)', () => {
  const stored = (over: Record<string, unknown> = {}) => ({
    'SELECT status, created_at': [
      { status: 'PUBLISHED', created_at: WHEN, ...over },
    ],
  });
  const edit = (tx: TxQuery, at: Date) =>
    editReview(tx, { ...GOOD, rating: 2, userId: USER, id: 9 }, at);

  it('sends it back to moderation, clearing a rejection, within 30 days of when it was written', async () => {
    const { tx, ran } = fake(stored());
    const inside = new Date(WHEN.getTime() + 30 * 86_400_000);
    expect(await edit(tx, inside)).toEqual({ id: 9, status: 'PENDING' });
    const [update] = ran('UPDATE product_reviews');
    expect(update.text).toContain("status = 'PENDING'");
    expect(update.text).toContain('rejection_code = NULL');
    expect(update.params).toEqual([2, 'Muy buena', 'Cumple lo que promete', 9]);
    expect(ran('SELECT status, created_at')[0].params).toEqual([9, USER]);
  });

  it('refuses the one that is not the account’s, the hidden one and the one past 30 days', async () => {
    const soon = new Date(WHEN.getTime() + 86_400_000);
    expect(await edit(fake().tx, soon)).toBe('REVIEW_NOT_FOUND');
    expect(await edit(fake(stored({ status: 'HIDDEN' })).tx, soon)).toBe(
      'REVIEW_EDIT_NOT_ALLOWED'
    );
    const late = new Date(WHEN.getTime() + 30 * 86_400_000 + 1);
    expect(await edit(fake(stored()).tx, late)).toBe(
      'REVIEW_EDIT_WINDOW_CLOSED'
    );
  });

  it('judges the text first', async () => {
    const { tx, sql } = fake();
    expect(
      await editReview(
        tx,
        { ...GOOD, body: 'corto', userId: USER, id: 9 },
        WHEN
      )
    ).toBe('REVIEW_TEXT_LENGTH');
    expect(sql).toEqual([]);
  });
});

describe('what the account reads', () => {
  it('lists its reviews with when each stops being editable, and the lines it may review once each', async () => {
    const { db } = fake({
      'SELECT r.id, p.slug': [
        {
          id: 3,
          slug: 'tent',
          rating: 4,
          title: 'Bien',
          body: 'Todo bien con ella',
          status: 'REJECTED',
          rejection_code: 'SPAM',
          created_at: WHEN,
        },
      ],
      'SELECT oi.id': [
        { id: 11, order_number: 'YEK-2026-1', slug: 'lamp' },
        { id: 12, order_number: 'YEK-2026-0', slug: 'lamp' },
        { id: 13, order_number: 'YEK-2026-0', slug: 'rope' },
      ],
    });
    const mine = await ownReviews(db, USER);
    expect(mine.items).toEqual([
      {
        id: 3,
        slug: 'tent',
        rating: 4,
        title: 'Bien',
        body: 'Todo bien con ella',
        status: 'REJECTED',
        rejectionCode: 'SPAM',
        createdAt: WHEN.toISOString(),
        editableUntil: '2027-01-06T10:00:00.000Z',
      },
    ]);
    expect(mine.eligible).toEqual([
      { orderItemId: 11, orderNumber: 'YEK-2026-1', slug: 'lamp' },
      { orderItemId: 13, orderNumber: 'YEK-2026-0', slug: 'rope' },
    ]);
    expect(await listOwnReviews(db, USER)).toHaveLength(1);
  });
});

describe('what everyone reads', () => {
  const published = (id: number) => ({
    id,
    rating: 5,
    title: 'Muy buena',
    body: 'Cumple lo que promete',
    display_name: 'Ana F.',
    created_at: WHEN,
  });

  it('sums the stars of the published reviews with one rounding, and is all zeros without any', async () => {
    const query = { limit: 10, cursor: null, rating: null };
    const withProduct = (answers: Record<string, unknown>) =>
      fake({ 'SELECT DISTINCT m.id': [{ id: 7 }], ...answers }).db;
    const summaryOf = async (db: Db) =>
      (await publishedReviews(db, 'arnes', query))?.summary;
    expect(
      await summaryOf(
        withProduct({
          'SELECT rating, COUNT': [
            { rating: 5, n: 2 },
            { rating: 4, n: 1 },
          ],
        })
      )
    ).toEqual({
      averageRating: 4.7,
      reviewCount: 3,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 2 },
    });
    expect(await summaryOf(withProduct({}))).toEqual({
      averageRating: 0,
      reviewCount: 0,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    });
  });

  it('answers nothing for a product that is not in the store', async () => {
    expect(
      await publishedReviews(fake().db, 'nope', {
        limit: 2,
        cursor: null,
        rating: null,
      })
    ).toBeNull();
  });

  it('pages by cursor, one star at a time, with the summary of the whole product', async () => {
    const { db, ran } = fake({
      'SELECT DISTINCT m.id': [{ id: 7 }],
      'SELECT r.id, r.rating, r.title': [
        published(30),
        published(29),
        published(28),
      ],
      'SELECT rating, COUNT': [{ rating: 5, n: 3 }],
    });
    const page = await publishedReviews(db, 'tent', {
      limit: 2,
      cursor: { t: WHEN.toISOString(), i: 31 },
      rating: 5,
    });
    expect(page?.items.map((review) => review.id)).toEqual([30, 29]);
    expect(page?.hasMore).toBe(true);
    expect(page?.nextCursor).toEqual(expect.any(String));
    expect(page?.items[0]).toMatchObject({
      verified: true,
      displayName: 'Ana F.',
    });
    expect(page?.summary.reviewCount).toBe(3);
    expect(ran('SELECT r.id, r.rating, r.title')[0].params).toEqual([
      [7],
      5,
      5,
      WHEN,
      WHEN,
      WHEN,
      31,
      3,
    ]);
    const first = await publishedReviews(db, 'tent', {
      limit: 5,
      cursor: null,
      rating: null,
    });
    expect(first?.hasMore).toBe(false);
    expect(ran('SELECT r.id, r.rating, r.title')[1].params.slice(1, 8)).toEqual(
      [null, null, null, null, null, null, 6]
    );
  });

  it('gathers those of a whole family, each with what its author bought in both languages (FC 148)', async () => {
    const { db, ran } = fake({
      'SELECT DISTINCT m.id': [{ id: 7 }, { id: 8 }],
      'SELECT r.id, r.rating, r.title': [
        { ...published(30), variant_es: 'Negro, 26', variant_en: 'Black, 26' },
        { ...published(29), variant_es: null, variant_en: null },
      ],
      'SELECT rating, COUNT': [{ rating: 5, n: 2 }],
    });
    const page = await publishedReviews(db, 'bota', {
      limit: 5,
      cursor: null,
      rating: null,
    });
    expect(page?.items[0].variant).toEqual({
      'es-MX': 'Negro, 26',
      en: 'Black, 26',
    });
    // A loose product says nothing of variants: its answer stays as it was.
    expect(page?.items[1]).not.toHaveProperty('variant');
    // The address may be that of the family or of any of its variants.
    expect(ran('SELECT DISTINCT m.id')[0].params).toEqual(['bota', 'bota']);
    expect(ran('SELECT r.id, r.rating, r.title')[0].params[0]).toEqual([7, 8]);
    expect(ran('SELECT rating, COUNT')[0].params).toEqual([[7, 8]]);
  });

  it('gives the three most recent for the static page', async () => {
    const { db, ran } = fake({
      'SELECT r.id, r.rating, r.title': [published(3), published(2)],
    });
    expect((await recentReviews(db, [7])).map((review) => review.id)).toEqual([
      3, 2,
    ]);
    expect(ran('SELECT r.id, r.rating, r.title')[0].text).toContain('LIMIT 3');
  });
});

describe('the block of the static page (T1.3)', () => {
  const recent = {
    id: 3,
    rating: 5,
    title: 'Muy buena',
    body: 'Cumple lo que promete',
    display_name: 'Ana F.',
    created_at: WHEN,
  };

  it('joins the average, the count and the latest, and is absent without published reviews', async () => {
    const rated = fake({
      'SELECT DISTINCT m.id': [{ id: 7 }],
      'SELECT rating, COUNT': [{ rating: 5, n: 2 }],
      'SELECT r.id, r.rating, r.title': [recent],
    });
    expect(await productReviewBlock(rated.db, 'arnes')).toMatchObject({
      averageRating: 5,
      reviewCount: 2,
      recentReviews: [{ id: 3, displayName: 'Ana F.' }],
    });
    const none = fake({ 'SELECT DISTINCT m.id': [{ id: 7 }] });
    expect(await productReviewBlock(none.db, 'arnes')).toBeUndefined();
  });

  it('is absent for a product that does not exist or is not active', async () => {
    const { db, ran } = fake();
    expect(await productReviewBlock(db, 'no-existe')).toBeUndefined();
    expect(ran('SELECT DISTINCT m.id')[0].text).toContain('is_active = 1');
  });
});

describe('the moderation queue', () => {
  it('lists the oldest first, by cursor, of one state or of all', async () => {
    const row = (id: number, over: Record<string, unknown> = {}) => ({
      id,
      slug: 'tent',
      rating: 1,
      title: 'Mala',
      body: 'No funcionó como esperaba',
      display_name: 'Ana F.',
      locale: 'es-MX',
      status: 'REJECTED',
      rejection_code: 'OTHER',
      rejection_reason: 'Habla de otro producto',
      moderated_at: WHEN,
      created_at: WHEN,
      ...over,
    });
    const { db, ran } = fake({
      'SELECT r.id, p.slug, r.rating': [
        row(1),
        row(2, { moderated_at: null, status: 'PENDING', rejection_code: null }),
        row(3),
      ],
    });
    const page = await reviewQueue(db, {
      limit: 2,
      cursor: { t: WHEN.toISOString(), i: 0 },
      status: 'PENDING',
    });
    expect(page.items).toHaveLength(2);
    expect(page.items[0]).toMatchObject({
      slug: 'tent',
      status: 'REJECTED',
      rejectionCode: 'OTHER',
      rejectionReason: 'Habla de otro producto',
      moderatedAt: WHEN.toISOString(),
    });
    expect(page.items[1]).toMatchObject({ moderatedAt: null });
    expect(page.hasMore).toBe(true);
    expect(ran('SELECT r.id, p.slug, r.rating')[0].text).toContain(
      'ORDER BY r.created_at ASC, r.id ASC'
    );
    await reviewQueue(db, { limit: 5, cursor: null, status: null });
    expect(ran('SELECT r.id, p.slug, r.rating')[1].params.slice(0, 2)).toEqual([
      null,
      null,
    ]);
  });
});

describe('moderating a review (T1.2, T2.4)', () => {
  const actor = { userId: MOD, ip: '203.0.113.9' };
  const at = (status: string) =>
    fake({ 'SELECT status FROM product_reviews': [{ status }] });

  it('approves a pending one whatever its stars, and traces the states and nothing of the text', async () => {
    const { tx, ran } = at('PENDING');
    expect(
      await moderateReview(tx, { id: 9, action: 'APPROVE', actor }, WHEN)
    ).toEqual({ id: 9, status: 'PUBLISHED' });
    expect(ran('SELECT status FROM product_reviews')[0].text).toContain(
      'FOR UPDATE'
    );
    expect(ran('UPDATE product_reviews')[0].params).toEqual([
      'PUBLISHED',
      null,
      null,
      MOD,
      WHEN,
      9,
    ]);
    const [audit] = ran('INSERT INTO audit_log');
    expect(audit.params.slice(0, 5)).toEqual([
      MOD,
      'REVIEW_APPROVED',
      'reviews',
      '9',
      JSON.stringify({ status: 'PENDING' }),
    ]);
    expect(audit.params[5]).toBe(
      JSON.stringify({ status: 'PUBLISHED', reason: null })
    );
    expect(JSON.stringify(audit.params)).not.toContain('Cumple');
  });

  it('rejects with a code, and keeps the note only for OTHER', async () => {
    const spam = at('PENDING');
    await moderateReview(
      spam.tx,
      {
        id: 9,
        action: 'REJECT',
        rejectionCode: 'SPAM',
        rejectionReason: 'ignored',
        actor,
      },
      WHEN
    );
    expect(spam.ran('UPDATE product_reviews')[0].params).toEqual([
      'REJECTED',
      'SPAM',
      null,
      MOD,
      WHEN,
      9,
    ]);
    const other = at('PENDING');
    await moderateReview(
      other.tx,
      {
        id: 9,
        action: 'REJECT',
        rejectionCode: 'OTHER',
        rejectionReason: '  Habla de otro producto  ',
        actor,
      },
      WHEN
    );
    expect(other.ran('UPDATE product_reviews')[0].params.slice(0, 3)).toEqual([
      'REJECTED',
      'OTHER',
      'Habla de otro producto',
    ]);
    expect(other.ran('INSERT INTO audit_log')[0].params[1]).toBe(
      'REVIEW_REJECTED'
    );
    expect(
      JSON.stringify(other.ran('INSERT INTO audit_log')[0].params)
    ).not.toContain('Habla de otro');
  });

  it('hides and restores', async () => {
    const hide = at('PUBLISHED');
    expect(
      await moderateReview(hide.tx, { id: 9, action: 'HIDE', actor }, WHEN)
    ).toEqual({ id: 9, status: 'HIDDEN' });
    const restore = at('HIDDEN');
    expect(
      await moderateReview(
        restore.tx,
        { id: 9, action: 'RESTORE', actor },
        WHEN
      )
    ).toEqual({ id: 9, status: 'PUBLISHED' });
    expect(restore.ran('INSERT INTO audit_log')[0].params[1]).toBe(
      'REVIEW_RESTORED'
    );
  });

  it('refuses a review that is not there, a step it cannot take and a rejection without its reason, and changes nothing', async () => {
    expect(
      await moderateReview(fake().tx, { id: 9, action: 'APPROVE', actor }, WHEN)
    ).toBe('REVIEW_NOT_FOUND');
    const published = at('PUBLISHED');
    expect(
      await moderateReview(
        published.tx,
        { id: 9, action: 'APPROVE', actor },
        WHEN
      )
    ).toBe('REVIEW_INVALID_TRANSITION');
    const pending = at('PENDING');
    expect(
      await moderateReview(
        pending.tx,
        { id: 9, action: 'REJECT', rejectionCode: 'TOO_LOW', actor },
        WHEN
      )
    ).toBe('REVIEW_REASON_REQUIRED');
    for (const { ran } of [published, pending]) {
      expect(ran('UPDATE')).toEqual([]);
      expect(ran('INSERT')).toEqual([]);
    }
  });
});

describe('approving several reviews at once (FC 125 T2.4)', () => {
  const actor = { userId: MOD, ip: '203.0.113.9' };

  it('locks the ids once, deduplicated and ascending, publishes the pending ones and traces each', async () => {
    const { tx, ran } = fake({
      'SELECT id, status FROM product_reviews': [
        { id: 3, status: 'PENDING' },
        { id: 5, status: 'PUBLISHED' },
        { id: 8, status: 'PENDING' },
      ],
    });
    expect(
      await bulkApproveReviews(tx, { ids: [8, 3, 12, 5, 3, 8], actor }, WHEN)
    ).toEqual({
      approved: [3, 8],
      skipped: [
        { id: 5, code: 'REVIEW_INVALID_TRANSITION' },
        { id: 12, code: 'REVIEW_NOT_FOUND' },
      ],
    });
    const [lock] = ran('SELECT id, status FROM product_reviews');
    expect(lock.text).toContain('WHERE id IN (?) ORDER BY id FOR UPDATE');
    expect(lock.params).toEqual([[3, 5, 8, 12]]);
    const updates = ran('UPDATE product_reviews');
    expect(updates).toHaveLength(1);
    expect(updates[0].params).toEqual(['PUBLISHED', MOD, WHEN, [3, 8]]);
    const audits = ran('INSERT INTO audit_log');
    expect(audits.map(({ params }) => params.slice(0, 4))).toEqual([
      [MOD, 'REVIEW_APPROVED', 'reviews', '3'],
      [MOD, 'REVIEW_APPROVED', 'reviews', '8'],
    ]);
    for (const { params } of audits) {
      expect(params[4]).toBe(JSON.stringify({ status: 'PENDING' }));
      expect(params[5]).toBe(
        JSON.stringify({ status: 'PUBLISHED', reason: null })
      );
      expect(params[6]).toBe('203.0.113.9');
    }
  });

  it('changes and traces nothing when no review of the batch is pending', async () => {
    const { tx, ran } = fake({
      'SELECT id, status FROM product_reviews': [
        { id: 4, status: 'REJECTED' },
        { id: 6, status: 'HIDDEN' },
      ],
    });
    expect(
      await bulkApproveReviews(tx, { ids: [6, 4, 7], actor }, WHEN)
    ).toEqual({
      approved: [],
      skipped: [
        { id: 4, code: 'REVIEW_INVALID_TRANSITION' },
        { id: 6, code: 'REVIEW_INVALID_TRANSITION' },
        { id: 7, code: 'REVIEW_NOT_FOUND' },
      ],
    });
    expect(ran('UPDATE')).toEqual([]);
    expect(ran('INSERT')).toEqual([]);
  });
});
