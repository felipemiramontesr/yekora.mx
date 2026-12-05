/**
 * The hourly encrypted backup of production (FC 090 · K-50, RPO ≤ 1 h) and its check (T1.2).
 *
 * Default mode, the cron of Hostinger: takes `createdAt` (UTC, before the dump), runs
 * `mysqldump --single-transaction --routines --triggers | gzip`, seals it in `YEKORA_HYB_V1` with
 * the public key (createdAt in the header the GCM authenticates), writes it as
 * `yekora_<createdAt>.sql.gz.hyb` and keeps the newest 48. The file appears under its final name
 * only once it is whole: it is written as `.partial` and renamed. The server holds the public
 * key only, so nobody on it can open a backup; the private key stays with Ω.
 *
 *   Environment: DB_HOST, DB_PORT (default 3306), DB_USER, DB_PASSWORD, DB_NAME, MYSQLDUMP_BIN
 *   (the explicit path of mysqldump, never a PATH lookup), BACKUP_PUBLIC_KEY (path of the PEM) and
 *   BACKUP_DIR (absolute, never under public_html). The password travels as MYSQL_PWD in the
 *   child environment, never on the command line. Hostinger runs the bundle the api-release
 *   branch carries: `node --env-file=<file> hourlyBackup.mjs`.
 *
 * `--verify [<file>]`, the step of .github/workflows/backup-rpo-check.yml: reads the clear header
 * of the newest backup downloaded from the server (no file: the server had none) and prints the
 * row of T1.2 (scripts/lib/drDrill.ts). Exit 0 only for `DR_RPO_COMPLIANT`. It has no private key,
 * so it cannot check the GCM tag; every restore with `--from` and the CI drill do.
 *
 * CLI:
 *   node --env-file=<file> hourlyBackup.mjs     (Hostinger cron)
 *   bun scripts/hourlyBackup.ts --verify [<file>]
 *
 * @module
 */
import { spawn } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, isAbsolute, join, sep } from 'node:path';
import { createGzip } from 'node:zlib';
import { encryptHybridToFile, readHybHeader } from './lib/backupCrypto';
import {
  assessHourlyBackup,
  backupsToPrune,
  hourlyBackupName,
  type HourlyBackupEvidence,
} from './lib/drDrill';

/** Reads a required variable; fails with its name only, never its value. */
function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Waits for mysqldump and turns a non-zero exit into an error. */
function exited(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`mysqldump exited with code ${code}`))
    );
  });
}

/** The folder of the backups: absolute and outside the web root, so no URL ever serves one. */
function backupDir(): string {
  const dir = requiredEnv('BACKUP_DIR');
  if (!isAbsolute(dir)) throw new Error('BACKUP_DIR must be an absolute path');
  if (dir.split(sep).includes('public_html') || dir.includes('/public_html')) {
    throw new Error('BACKUP_DIR must be outside public_html');
  }
  return dir;
}

/** One hourly backup: dump, seal, rename when whole, prune to the newest 48. */
async function backUp(): Promise<void> {
  const dir = backupDir();
  const publicKeyPem = readFileSync(requiredEnv('BACKUP_PUBLIC_KEY'), 'utf8');
  const createdAtMs = Date.now();
  const name = hourlyBackupName(createdAtMs);
  const partial = join(dir, `${name}.partial`);
  const dump = spawn(
    requiredEnv('MYSQLDUMP_BIN'),
    [
      '-h',
      requiredEnv('DB_HOST'),
      '-P',
      process.env.DB_PORT ?? '3306',
      '-u',
      requiredEnv('DB_USER'),
      '--single-transaction',
      '--routines',
      '--triggers',
      requiredEnv('DB_NAME'),
    ],
    {
      env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD ?? '' },
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  );
  try {
    await Promise.all([
      encryptHybridToFile(
        dump.stdout!.pipe(createGzip()),
        partial,
        publicKeyPem,
        createdAtMs
      ),
      exited(dump),
    ]);
    if (statSync(partial).size < 1024)
      throw new Error('backup is suspiciously small (< 1 KB)');
    // Owner only, whatever umask the cron runs with (the folder is 700 too).
    chmodSync(partial, 0o600);
    renameSync(partial, join(dir, name));
  } finally {
    rmSync(partial, { force: true });
  }
  const pruned = backupsToPrune(readdirSync(dir));
  for (const old of pruned) rmSync(join(dir, old), { force: true });
  console.log(
    `[OK] ${name} · ${statSync(join(dir, name)).size} bytes · ${pruned.length} older pruned`
  );
}

/** The clear part of a downloaded backup: its name, size and the createdAt of its header. */
function evidenceOf(file: string): HourlyBackupEvidence {
  const head = Buffer.alloc(4096);
  const fd = openSync(file, 'r');
  let read: number;
  try {
    read = readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  let headerCreatedAtMs: number | null = null;
  try {
    headerCreatedAtMs =
      readHybHeader(head.subarray(0, read))?.createdAtMs ?? null;
  } catch {
    // Not a YEKORA_HYB_V1 header: B is false, and T1.2 says why.
  }
  return { name: basename(file), size: statSync(file).size, headerCreatedAtMs };
}

/** T1.2 on the newest backup downloaded from the server; exit 1 unless compliant. */
function verify(file: string | undefined): void {
  const evidence = file ? evidenceOf(file) : null;
  const verdict = assessHourlyBackup(evidence, Date.now());
  const detail =
    verdict.reason ??
    `createdAt ${new Date(verdict.createdAtMs!).toISOString()} · age ${(verdict.ageMs! / 60_000).toFixed(1)} min (budget 60 min)`;
  console.log(
    `[T1.2] ${verdict.code} · ${evidence?.name ?? 'none'} · ${detail}`
  );
  if (verdict.code !== 'DR_RPO_COMPLIANT') process.exitCode = 1;
}

const verifyAt = process.argv.indexOf('--verify');
try {
  if (verifyAt === -1) await backUp();
  else verify(process.argv[verifyAt + 1]);
} catch (error: unknown) {
  console.error(
    `[FAIL] ${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}
