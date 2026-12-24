/**
 * MariaDB access (FC 008, ADR 0003): a connection pool behind a two-method interface.
 *
 * Every statement is a static SQL string with `?` placeholders and a separate parameter array;
 * no ORM, no query builder, no string concatenation (OWASP A03, truth table T1.1). The
 * `scripts/checkNoRawSql.ts` guard enforces it on every `query(...)` call in apps/api/src.
 * Routes and repositories depend on {@link Db}, so tests run without a database.
 * FC 012: work that must commit or roll back as a whole (stock reservation and the order it
 * belongs to, a payment and its order transition) runs through {@link Transactional}, on one
 * pooled connection.
 *
 * @module
 */
import { randomInt } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import mysql from 'mysql2/promise';
import type { DbConfig } from '../config';

/** Minimal database port used by the repositories. */
export interface Db {
  /**
   * Runs one parameterized statement.
   *
   * @param sql - Static SQL text with `?` placeholders.
   * @param params - Values bound to the placeholders, in order.
   * @returns The result rows.
   */
  query<Row>(sql: string, params?: readonly unknown[]): Promise<Row[]>;
  /** Checks the connection (used by /health). */
  ping(): Promise<void>;
  /** Closes the pool (graceful shutdown). */
  close(): Promise<void>;
}

/** One connection inside a transaction: the same parameterized `query` as {@link Db}. */
export type TxQuery = Pick<Db, 'query'>;

/** A database that can run all-or-nothing work. */
export interface Transactional {
  /**
   * Runs `work` in one transaction on one connection: commits when it resolves, rolls back
   * when it throws (and rethrows), and always returns the connection to the pool.
   *
   * When MariaDB undoes it because of a lock (a deadlock, or a row that changed after the
   * transaction read), `work` runs again from the start, up to three more times: it must hold
   * nothing from one run to the next.
   *
   * @param work - Statements to run atomically.
   * @returns What `work` returned.
   */
  transaction<T>(work: (tx: TxQuery) => Promise<T>): Promise<T>;
}

/** How many more times a transaction undone by a lock runs. */
const RETRIES = 3;

/** The two errors after which MariaDB has already undone the whole transaction, not one statement. */
const UNDONE = new Set(['ER_LOCK_DEADLOCK', 'ER_CHECKREAD']);

/**
 * One run of a transaction. Its statements go out one at a time, and none after the transaction
 * was undone: the connection is then back in autocommit, so a statement still in line (of a
 * `Promise.all`) would be saved on its own.
 */
async function attempt<T>(
  pool: mysql.Pool,
  work: (tx: TxQuery) => Promise<T>,
  left: number
): Promise<T> {
  const connection = await pool.getConnection();
  // Empty until MariaDB undoes the transaction; then, the error that undid it.
  const undone: Error[] = [];
  let line: Promise<unknown> = Promise.resolve();
  const send = async (sql: string, params: readonly unknown[]) => {
    if (undone[0]) throw undone[0];
    try {
      const [rows] = await connection.query(sql, params as unknown[]);
      return rows;
    } catch (error) {
      if (UNDONE.has((error as { code?: string }).code ?? '')) {
        undone.push(error as Error);
      }
      throw error;
    }
  };
  const tx: TxQuery = {
    query<Row>(sql: string, params: readonly unknown[] = []) {
      const sent = line.then(() => send(sql, params));
      line = sent.catch(() => undefined);
      return sent as Promise<Row[]>;
    },
  };
  try {
    await connection.beginTransaction();
    const result = await work(tx);
    // Work that swallowed the error did not save anything either.
    if (undone[0]) throw undone[0];
    await connection.commit();
    connection.release();
    return result;
  } catch (error) {
    // Release in both paths without `finally`: the connection goes back to the pool either way,
    // once the statements still in line have ended inside the transaction.
    await line;
    await connection.rollback();
    connection.release();
    if (undone.length === 0 || left === 0) throw error;
  }
  // A short and uneven wait, so the two that collided do not meet again.
  await pause(randomInt(10, 60));
  return attempt(pool, work, left - 1);
}

/**
 * Creates the pooled MariaDB adapter.
 *
 * @param config - Connection settings from {@link loadConfig}.
 * @returns A {@link Db} with transactions, backed by a mysql2 pool of 10 connections.
 */
export function createDb(config: DbConfig): Db & Transactional {
  const pool = mysql.createPool({
    ...config,
    connectionLimit: 10,
    charset: 'utf8mb4',
    // DECIMAL columns arrive as strings unless asked: the FIX keeps its exact 4 decimals.
    decimalNumbers: false,
    timezone: 'Z',
  });
  return {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      const [rows] = await pool.query(sql, params as unknown[]);
      return rows as Row[];
    },
    async ping() {
      await pool.query('SELECT 1');
    },
    transaction: (work) => attempt(pool, work, RETRIES),
    async close() {
      await pool.end();
    },
  };
}
