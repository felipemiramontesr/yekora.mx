import { beforeEach, describe, expect, it, vi } from 'vitest';

const connection = {
  beginTransaction: vi.fn(async () => undefined),
  query: vi.fn(async () => [[{ affected: 1 }], []]),
  commit: vi.fn(async () => undefined),
  rollback: vi.fn(async () => undefined),
  release: vi.fn(),
};
const pool = {
  query: vi.fn(async () => [[{ one: 1 }], []]),
  end: vi.fn(async () => undefined),
  getConnection: vi.fn(async () => connection),
};
const createPool = vi.fn(() => pool);
vi.mock('mysql2/promise', () => ({ default: { createPool } }));

const { createDb } = await import('./db');
type TxQuery = import('./db').TxQuery;

const config = {
  host: '127.0.0.1',
  port: 3306,
  user: 'root',
  password: '',
  database: 'yekora_dev',
};

describe('createDb', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens a utf8mb4 pool that keeps DECIMAL exact and dates in UTC', () => {
    createDb(config);
    expect(createPool).toHaveBeenCalledWith({
      ...config,
      connectionLimit: 10,
      charset: 'utf8mb4',
      decimalNumbers: false,
      timezone: 'Z',
    });
  });

  it('passes the SQL and its parameters separately and returns the rows', async () => {
    const db = createDb(config);
    await expect(db.query('SELECT ? AS one', [1])).resolves.toEqual([
      { one: 1 },
    ]);
    expect(pool.query).toHaveBeenCalledWith('SELECT ? AS one', [1]);
  });

  it('binds an empty parameter list by default', async () => {
    await createDb(config).query('SELECT 1');
    expect(pool.query).toHaveBeenCalledWith('SELECT 1', []);
  });

  it('pings with SELECT 1 and closes the pool', async () => {
    const db = createDb(config);
    await db.ping();
    expect(pool.query).toHaveBeenCalledWith('SELECT 1');
    await db.close();
    expect(pool.end).toHaveBeenCalledOnce();
  });

  it('commits work done on one connection and returns its result', async () => {
    const db = createDb(config);
    const result = await db.transaction(async (tx) => {
      const rows = await tx.query<{ affected: number }>(
        'UPDATE t SET a = ?',
        [1]
      );
      await tx.query('SELECT 1');
      return rows[0].affected;
    });
    expect(result).toBe(1);
    expect(connection.query).toHaveBeenNthCalledWith(
      1,
      'UPDATE t SET a = ?',
      [1]
    );
    expect(connection.query).toHaveBeenNthCalledWith(2, 'SELECT 1', []);
    expect(connection.beginTransaction).toHaveBeenCalledOnce();
    expect(connection.commit).toHaveBeenCalledOnce();
    expect(connection.rollback).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledOnce();
    // The pool itself never ran the statements: they stayed inside the transaction.
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('rolls back and rethrows when the work fails, and still releases the connection', async () => {
    const db = createDb(config);
    await expect(
      db.transaction(async () => {
        throw new Error('insufficient stock');
      })
    ).rejects.toThrow('insufficient stock');
    expect(connection.rollback).toHaveBeenCalledOnce();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledOnce();
  });

  /** An error as mysql2 raises it. */
  const failure = (code: string) => Object.assign(new Error(code), { code });

  it.each(['ER_LOCK_DEADLOCK', 'ER_CHECKREAD'])(
    'runs the whole work again when MariaDB undid it with %s (FC 127 T2.6)',
    async (code) => {
      connection.query.mockRejectedValueOnce(failure(code));
      const work = vi.fn(async (tx: TxQuery) => {
        await tx.query('UPDATE t SET a = 1');
        return 'saved';
      });
      await expect(createDb(config).transaction(work)).resolves.toBe('saved');
      expect(work).toHaveBeenCalledTimes(2);
      expect(connection.rollback).toHaveBeenCalledOnce();
      expect(connection.commit).toHaveBeenCalledOnce();
      expect(connection.release).toHaveBeenCalledTimes(2);
    }
  );

  it('gives up after three more runs, and never repeats another error', async () => {
    const work = vi.fn((tx: TxQuery) => tx.query('UPDATE t SET a = 1'));
    for (let run = 0; run < 4; run += 1) {
      connection.query.mockRejectedValueOnce(failure('ER_LOCK_DEADLOCK'));
    }
    await expect(createDb(config).transaction(work)).rejects.toThrow(
      'ER_LOCK_DEADLOCK'
    );
    expect(work).toHaveBeenCalledTimes(4);
    connection.query.mockRejectedValueOnce(failure('ER_DUP_ENTRY'));
    await expect(createDb(config).transaction(work)).rejects.toThrow(
      'ER_DUP_ENTRY'
    );
    expect(work).toHaveBeenCalledTimes(5);
    connection.query.mockRejectedValueOnce(new Error('connection lost'));
    await expect(createDb(config).transaction(work)).rejects.toThrow(
      'connection lost'
    );
    expect(work).toHaveBeenCalledTimes(6);
    expect(connection.commit).not.toHaveBeenCalled();
  });

  it('sends no statement in line once the transaction was undone, nor commits work that hid it', async () => {
    connection.query.mockRejectedValueOnce(failure('ER_LOCK_DEADLOCK'));
    const runs: unknown[] = [];
    await createDb(config).transaction(async (tx) => {
      const sent = await Promise.allSettled([
        tx.query('UPDATE t SET a = 1'),
        tx.query('UPDATE t SET a = 2'),
      ]);
      runs.push(sent.map((one) => one.status));
    });
    expect(runs).toEqual([
      ['rejected', 'rejected'],
      ['fulfilled', 'fulfilled'],
    ]);
    // One in the first run and two in the second: `a = 2` never went out on its own.
    expect(connection.query).toHaveBeenCalledTimes(3);
    expect(connection.commit).toHaveBeenCalledOnce();
  });

  it('waits for the statements in line before it rolls back', async () => {
    connection.query.mockRejectedValueOnce(failure('ER_DUP_ENTRY'));
    await expect(
      createDb(config).transaction((tx) =>
        Promise.all([tx.query('INSERT 1'), tx.query('INSERT 2')])
      )
    ).rejects.toThrow('ER_DUP_ENTRY');
    expect(connection.query).toHaveBeenCalledTimes(2);
    expect(connection.query.mock.invocationCallOrder[1]).toBeLessThan(
      connection.rollback.mock.invocationCallOrder[0]
    );
  });
});
