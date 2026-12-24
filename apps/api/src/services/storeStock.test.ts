/**
 * FC 127 T2.3 on the source itself: the units live in `location_stock`, each in its store. No
 * running code reads or writes the two old columns of `products`, writes a row of the four tables
 * without its store, or knows a store by its number.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ROOTS = ['apps/api/src', 'scripts'];

/** Every string of the running code that holds SQL, with the file it is in. */
const statements = ROOTS.flatMap((root) =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .flatMap((name) => {
      const source = readFileSync(`${root}/${name}`, 'utf8');
      return [...source.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g)]
        .map(([text]) => text.slice(1, -1).trim())
        .filter((text) => /^(SELECT|INSERT|UPDATE|DELETE)\b/.test(text))
        .map((sql) => ({ file: `${root}/${name}`, sql }));
    })
);

const found = (forbidden: (sql: string) => boolean) =>
  statements.filter(({ sql }) => forbidden(sql));

/** Whether a statement uses the units `products` kept before the stores. */
const usesOldStock = (sql: string) =>
  /\b(p|products)\.(stock|reserved_stock)\b/.test(sql) ||
  /^INSERT (IGNORE )?INTO products \([^)]*\bstock\b/.test(sql) ||
  (/\b(FROM|UPDATE) products\b/.test(sql) &&
    /\b(stock|reserved_stock)\b/.test(sql) &&
    !sql.includes('location_stock'));

const TABLES = 'orders|order_returns|pos_shifts|inventory_movements';

describe('the stock belongs to a store, in every statement (FC 127 T2.3)', () => {
  it('reads the source: there are statements to check', () => {
    expect(statements.length).toBeGreaterThan(300);
    expect(
      found((sql) => sql.includes('location_stock')).length
    ).toBeGreaterThan(10);
  });

  it.each([
    'SELECT id, stock FROM products WHERE id = ?',
    'UPDATE products SET stock = stock - 1 WHERE id = ?',
    'UPDATE products p JOIN order_items i SET p.reserved_stock = 0',
    'INSERT INTO products (sku, stock) VALUES (?, ?)',
  ])('would catch %s', (sql) => {
    expect(usesOldStock(sql)).toBe(true);
  });

  it('never uses the old columns of products', () => {
    expect(found(usesOldStock)).toEqual([]);
  });

  it('writes the store in every order, return, shift and movement', () => {
    const insert = new RegExp(
      String.raw`^INSERT (IGNORE )?INTO (${TABLES}) \((?![^)]*\blocation_id\b)`
    );
    expect(found((sql) => insert.test(sql))).toEqual([]);
  });

  it('knows no store by its number or its code', () => {
    expect(
      found((sql) => /location_id\s*(=|IN \()\s*\d|TIENDA_1/.test(sql))
    ).toEqual([]);
  });
});
