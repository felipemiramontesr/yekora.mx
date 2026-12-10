/**
 * Purges the sandbox orders before going live (FC 027 T2.1; logic in scripts/lib/sandboxPurge.ts).
 *
 * Connection from the environment, as scripts/migrateDb.ts: DB_HOST, DB_PORT (default 3306),
 * DB_USER, DB_PASSWORD, DB_NAME. It is a dry run unless `--execute` is given, and either way it
 * prints only counts, never a secret or personal data. Add `PAYMENTS_MODE` to the environment to
 * have the mode written in the evidence line (FC 097).
 *
 * CLI: `bun scripts/purgeSandboxOrders.ts --all-test [--execute]`
 *   or `bun scripts/purgeSandboxOrders.ts --orders YEK-2026-XXXXXXXX,… [--execute]`
 * `--expect-fingerprint <12 hex>` refuses a batch other than the one a dry run showed, and
 * `--redact-order-numbers` keeps order numbers out of a public log (FC 098).
 * exit 0 = purged (or counted) · exit 1 = refused, nothing deleted.
 */
import mysql from 'mysql2/promise';
import type { TxQuery } from '../apps/api/src/services/db';
import {
  parsePurgeArgs,
  PURGE_USAGE,
  purgeSandboxOrders,
  refusalLine,
  successLines,
} from './lib/sandboxPurge';

const parsed = parsePurgeArgs(process.argv.slice(2));
if (parsed === null) {
  console.error(PURGE_USAGE);
  process.exit(1);
}
const { selection, dryRun, expectedFingerprint, redact } = parsed;

const connection = await mysql.createConnection({
  host: process.env.DB_HOST ?? '',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? '',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? '',
});
const tx: TxQuery = {
  async query<Row>(sql: string, params: readonly unknown[] = []) {
    const [rows] = await connection.query(sql, params as unknown[]);
    return rows as Row[];
  },
};
try {
  const outcome = await purgeSandboxOrders(
    {
      async transaction(work) {
        await connection.beginTransaction();
        try {
          const result = await work(tx);
          await connection.commit();
          return result;
        } catch (error) {
          await connection.rollback();
          throw error;
        }
      },
    },
    selection,
    { dryRun, expectedFingerprint }
  );
  if (!outcome.ok) {
    console.error(refusalLine(outcome, redact));
    process.exitCode = 1;
  } else {
    // Evidence for the rehearsal log (FC 097); the workflow publishes it too (FC 098).
    for (const line of successLines(
      outcome,
      new Date(),
      process.env.PAYMENTS_MODE
    ))
      console.log(line);
  }
} finally {
  await connection.end();
}
