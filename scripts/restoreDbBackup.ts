/**
 * Encrypted backup and restore drill (FC 008 F1, FC 090 · K-50: RTO ≤ 15 min, measured and
 * enforced here).
 *
 * The backup is the production pipeline's: `mysqldump --single-transaction --routines --triggers
 * | gzip`, encrypted in one of the two authenticated formats of scripts/lib/backupCrypto.ts:
 * `YEKORA_GCM_V1` (a shared secret; the backups before each migration) or `YEKORA_HYB_V1` (a
 * public key; the hourly backup, FC 090). The restore reads the format from the file's first
 * bytes, decrypts to a temporary file and loads it only after its tag verified, so a wrong key or
 * an altered byte never reaches the database. Earlier backups (`Salted__`, openssl `aes-256-cbc
 * -pbkdf2`, FC 008–009) are still restored through openssl.
 *
 * `--rehearse` is the drill of T1.1 (RestoreIntegrityGate): it dumps DB_NAME once, seals the dump
 * in both formats with keys made for this run only, proves that one flipped byte of the
 * ciphertext (and, in `YEKORA_HYB_V1`, of the header that carries `createdAt`) is refused before
 * the database is touched, restores the hybrid copy into RESTORE_DB_NAME and compares tables, row
 * counts, the images of `media_blobs` (`--min-media <n>`) and the structural fingerprint. It
 * prints `[DR_DRILL_CERTIFIED]` or the code that failed, and exits 1 unless certified.
 *
 * `--from <file>` (FC 009 F0 · K-12) restores a backup downloaded from production into
 * RESTORE_DB_NAME and times it: the real RTO drill. It fails when an image no longer matches its
 * key or the restore took more than 15 minutes. A `YEKORA_GCM_V1` file opens with
 * RESTORE_BACKUP_KEY and a `YEKORA_HYB_V1` one with RESTORE_PRIVATE_KEY (the PEM itself or the
 * path to it), both set by Ω for that one command, so no production key sits in .env.local.
 *
 * Environment (Bun loads .env.local): DB_HOST (localhost only), DB_PORT, DB_USER, DB_PASSWORD,
 * DB_NAME, RESTORE_DB_NAME (scratch database, must differ from DB_NAME), MYSQL_BIN (folder with
 * mysql and mysqldump, e.g. C:\xampp\mysql\bin), and OPENSSL_BIN only to restore a legacy openssl
 * backup. Executables come from explicit paths, never from PATH. Passwords travel in the child
 * environment (MYSQL_PWD, -pass env:), never on the command line.
 *
 * CLI:
 *   bun scripts/restoreDbBackup.ts --rehearse [--min-media <n>]
 *   bun scripts/restoreDbBackup.ts --from <backup> [--expect-tables <n>]
 *
 * @module
 */
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import mysql from 'mysql2/promise';
import {
  decryptHybridToFile,
  decryptToFile,
  encryptHybridToFile,
  encryptToFile,
  GCM_HEADER_BYTES,
  isGcmBackup,
  isHybBackup,
  readHybHeader,
  TAG_BYTES,
} from './lib/backupCrypto';
import {
  formatFingerprint,
  sqlForDatabase,
  toFingerprint,
} from './lib/dbParity';
import {
  computeBackupAgeMs,
  evaluateRestoreDrill,
  evaluateRpoCompliance,
  RTO_BUDGET_MS,
  verifyMediaBlobs,
} from './lib/drDrill';
import { isLocalHost, isYekoraDatabase } from './lib/migrations';

/** Reads a required variable; fails with its name only, never its value. */
function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.local)`);
  return value;
}

/** Value following a flag, or undefined when the flag is absent. */
function flagValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : (process.argv[index + 1] ?? '');
}

const fromFile = flagValue('--from');
const host = requiredEnv('DB_HOST');
const port = process.env.DB_PORT ?? '3306';
const user = requiredEnv('DB_USER');
// Empty is valid locally (XAMPP root default).
const password = process.env.DB_PASSWORD ?? '';
const source = requiredEnv('DB_NAME');
const target = requiredEnv('RESTORE_DB_NAME');
const mysqlBin = requiredEnv('MYSQL_BIN');
const childEnv = { ...process.env, MYSQL_PWD: password };
const connectionArgs = ['-h', host, '-P', port, '-u', user];
const FINGERPRINT_SQL = readFileSync(
  join(process.cwd(), 'scripts', 'sql', 'schemaFingerprint.sql'),
  'utf8'
);

/** The key that opens a backup: the shared secret of `YEKORA_GCM_V1` and openssl, or a private key. */
interface Keys {
  secret?: string;
  privateKeyPem?: string;
}

/** Waits for a child process and turns a non-zero exit into an error naming the tool. */
function exited(name: string, child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${name} exited with code ${code}`))
    );
  });
}

/** mysqldump | gzip → file: the dump both formats of the rehearsal seal. */
async function dump(gzFile: string): Promise<void> {
  const child = spawn(
    join(mysqlBin, 'mysqldump'),
    [
      ...connectionArgs,
      '--single-transaction',
      '--routines',
      '--triggers',
      source,
    ],
    { env: childEnv, stdio: ['ignore', 'pipe', 'inherit'] }
  );
  await Promise.all([
    pipeline(child.stdout!, createGzip(), createWriteStream(gzFile)),
    exited('mysqldump', child),
  ]);
  if (statSync(gzFile).size < 1024)
    throw new Error('backup is suspiciously small (< 1 KB)');
}

/** The first bytes of a file, enough for any header. */
function headOf(file: string, bytes = 4096): Buffer {
  const head = Buffer.alloc(bytes);
  const fd = openSync(file, 'r');
  try {
    return head.subarray(0, readSync(fd, head, 0, bytes, 0));
  } finally {
    closeSync(fd);
  }
}

/** The first line of a MariaDB 11.x dump, which a 10.x client (XAMPP) refuses as `\-`. */
const SANDBOX_LINE = /^\/\*M!999999\\- enable the sandbox mode \*\/\s*$/;

/**
 * Drops the sandbox directive of a MariaDB 11.x dump when it is the very first line, so a 10.x
 * client can load production's backup (FC 090 F2, K-12 #1). Safe here only because the file was
 * authenticated by its GCM tag before this point: nobody could have added a `\!` command to it.
 * Every other byte passes through untouched.
 */
function withoutSandboxLine(): Transform {
  let head: Buffer | null = Buffer.alloc(0);
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (head === null) return done(null, chunk);
      head = Buffer.concat([head, chunk]);
      const newline = head.indexOf(0x0a);
      if (newline === -1 && head.length < 4096) return done();
      const first = head.subarray(
        0,
        newline === -1 ? head.length : newline + 1
      );
      const all = head;
      head = null;
      const drop = SANDBOX_LINE.test(first.toString('latin1'));
      done(null, drop ? all.subarray(first.length) : all);
    },
    flush(done) {
      done(null, head !== null && head.length > 0 ? head : undefined);
    },
  });
}

/** gzipped dump on disk | gunzip | mysql → target database. */
async function load(gzFile: string): Promise<void> {
  const client = spawn(join(mysqlBin, 'mysql'), [...connectionArgs, target], {
    env: childEnv,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  await Promise.all([
    pipeline(
      createReadStream(gzFile),
      createGunzip(),
      withoutSandboxLine(),
      client.stdin!
    ),
    exited('mysql', client),
  ]);
}

/** Decrypts an authenticated backup into `gzFile` by its format; the output exists only if it verified. */
async function decrypt(file: string, gzFile: string, keys: Keys) {
  if (isHybBackup(headOf(file))) {
    if (!keys.privateKeyPem) throw new Error('RESTORE_PRIVATE_KEY is not set');
    await decryptHybridToFile(file, gzFile, keys.privateKeyPem);
  } else {
    if (!keys.secret) throw new Error('RESTORE_BACKUP_KEY is not set');
    await decryptToFile(file, gzFile, keys.secret);
  }
}

/**
 * Inverse of the backup. An authenticated file is verified in full into a temporary file before
 * mysql reads a byte of it; a legacy openssl file keeps its FC 008 path.
 */
async function restore(file: string, keys: Keys): Promise<void> {
  const head = headOf(file);
  if (!isGcmBackup(head) && !isHybBackup(head)) {
    return restoreLegacy(file, keys);
  }
  const workDir = mkdtempSync(join(tmpdir(), 'yekora-decrypt-'));
  const gzFile = join(workDir, 'backup.sql.gz');
  try {
    await decrypt(file, gzFile, keys);
    await load(gzFile);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/** openssl enc -d | gunzip | mysql: backups taken before FC 010 (`Salted__`, AES-256-CBC). */
async function restoreLegacy(file: string, keys: Keys): Promise<void> {
  if (!keys.secret) throw new Error('RESTORE_BACKUP_KEY is not set');
  const env = { ...childEnv, BACKUP_KEY: keys.secret };
  const decryptor = spawn(
    requiredEnv('OPENSSL_BIN'),
    [
      'enc',
      '-d',
      '-aes-256-cbc',
      '-pbkdf2',
      '-pass',
      'env:BACKUP_KEY',
      '-in',
      file,
    ],
    { env, stdio: ['ignore', 'pipe', 'inherit'] }
  );
  const loader = spawn(join(mysqlBin, 'mysql'), [...connectionArgs, target], {
    env,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  await Promise.all([
    pipeline(decryptor.stdout!, createGunzip(), loader.stdin!),
    exited('openssl', decryptor),
    exited('mysql', loader),
  ]);
}

/** Row count of every base table of a schema, by table name. */
async function rowCounts(
  connection: mysql.Connection,
  schema: string
): Promise<Map<string, number>> {
  const [tables] = await connection.query<mysql.RowDataPacket[]>(
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
    [schema]
  );
  const totals = await Promise.all(
    tables.map(async ({ name }) => {
      const [[row]] = await connection.query<mysql.RowDataPacket[]>(
        'SELECT COUNT(*) AS total FROM ??.??',
        [schema, name]
      );
      return [String(name), Number(row.total)] as const;
    })
  );
  return new Map(totals);
}

/** The structural fingerprint of a schema (scripts/sql/schemaFingerprint.sql), as the summary prints it. */
async function fingerprintOf(
  connection: mysql.Connection,
  schema: string
): Promise<string> {
  const [results] = await connection.query<mysql.RowDataPacket[][]>(
    sqlForDatabase(FINGERPRINT_SQL, schema)
  );
  const [row] = results[results.length - 1];
  return formatFingerprint(
    toFingerprint({ fingerprint: row.fingerprint, elements: row.elements })
  );
}

/** Local server, scratch database distinct from the source, Yekora databases only. */
function assertSafeTargets(): void {
  if (!isLocalHost(host))
    throw new Error(`restores only run on localhost, not ${host}`);
  if (target === source)
    throw new Error('RESTORE_DB_NAME must differ from DB_NAME');
  // The local server is shared with other projects: only Yekora databases are ever touched.
  if (!isYekoraDatabase(source) || !isYekoraDatabase(target)) {
    throw new Error(
      'DB_NAME and RESTORE_DB_NAME must both be Yekora databases'
    );
  }
}

/** Opens a server connection and recreates the empty scratch database. */
async function freshTarget(): Promise<mysql.Connection> {
  const connection = await mysql.createConnection({
    host,
    port: Number(port),
    user,
    password,
    multipleStatements: true,
    charset: 'utf8mb4',
  });
  await connection.query('DROP DATABASE IF EXISTS ??', [target]);
  await connection.query(
    'CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
    [target]
  );
  return connection;
}

const seconds = (ms: number) => (ms / 1000).toFixed(1);

/** The PEM of RESTORE_PRIVATE_KEY: the key itself, or the file that holds it. */
function privateKeyFromEnv(): string | undefined {
  const value = process.env.RESTORE_PRIVATE_KEY;
  if (!value) return undefined;
  return value.startsWith('-----BEGIN') ? value : readFileSync(value, 'utf8');
}

/** What the clear header of an hourly backup says of its age; informative, a restore may be of any age. */
function reportAge(file: string): void {
  const header = readHybHeader(headOf(file));
  if (header === null) return;
  const ageMs = computeBackupAgeMs(Date.now(), header.createdAtMs);
  const verdict = evaluateRpoCompliance({
    hasValidBackup: true,
    backupAgeMs: ageMs,
  });
  console.log(
    `[RPO] createdAt ${new Date(header.createdAtMs).toISOString()} · age ${seconds(ageMs)} s · ${verdict} (informative)`
  );
}

/**
 * K-12 drill: restores a downloaded production backup into the scratch database and times it.
 * The file must decrypt with its key (in `YEKORA_HYB_V1`, its createdAt included), load without
 * errors, keep every image intact and finish within the RTO; with `--expect-tables` the restored
 * copy must have exactly that many tables.
 */
async function restoreFrom(file: string): Promise<void> {
  assertSafeTargets();
  const keys: Keys = {
    secret: process.env.RESTORE_BACKUP_KEY,
    privateKeyPem: privateKeyFromEnv(),
  };
  const size = statSync(file).size;
  const expectTables = flagValue('--expect-tables');
  if (isHybBackup(headOf(file))) reportAge(file);
  const connection = await freshTarget();
  try {
    const started = Date.now();
    await restore(file, keys);
    const elapsed = Date.now() - started;
    const counts = await rowCounts(connection, target);
    if (expectTables !== undefined && counts.size !== Number(expectTables)) {
      throw new Error(
        `restored ${counts.size} tables, expected ${expectTables}`
      );
    }
    const media = await verifyMediaBlobs(connection, target);
    const rows = [...counts].map(([table, total]) => `${table}=${total}`);
    const detail = rows.length > 0 ? ' (' + rows.join(', ') + ')' : '';
    console.log(
      `[OK] backup decrypted and loaded into ${target}: ${counts.size} tables${detail}.`
    );
    console.log(
      `[MEDIA] ${media.count} images · ${media.totalBytes} bytes · ${media.mismatches} with another SHA-256`
    );
    console.log(
      `[PARITY] ${await fingerprintOf(connection, target)} (compare with EXPECTED_FINGERPRINT of deploy.yml)`
    );
    console.log(
      `[RTO] decrypt + restore ${seconds(elapsed)} s (budget ${seconds(RTO_BUDGET_MS)} s) · backup size ${size} bytes`
    );
    if (media.mismatches > 0) throw new Error('DR_MEDIA_INTEGRITY_FAILED');
    if (elapsed > RTO_BUDGET_MS) throw new Error('DR_RTO_EXCEEDED');
  } finally {
    await connection.end();
  }
}

/** Flips one byte at `offset` of a copy of `file` and proves the copy does not decrypt. */
async function refusedWhenAltered(
  file: string,
  offset: number,
  keys: Keys,
  workDir: string
): Promise<boolean> {
  const altered = readFileSync(file);
  altered[offset] ^= 0x01;
  const copy = join(workDir, `altered-${offset}`);
  const out = join(workDir, `altered-${offset}.sql.gz`);
  writeFileSync(copy, altered);
  try {
    await decrypt(copy, out, keys);
    return false;
  } catch {
    // Refused by its tag, and nothing was left behind for mysql to read.
    return !existsSync(out);
  }
}

/** One byte inside the ciphertext: after the header, before the tag. */
const insideCiphertext = (headerBytes: number, size: number) =>
  headerBytes + Math.floor((size - TAG_BYTES - headerBytes) / 2);

/** The rehearsal of T1.1, run on local databases with keys made for this run only. */
async function rehearse(): Promise<void> {
  assertSafeTargets();
  const minMedia = Number(flagValue('--min-media') ?? '0');
  if (!Number.isInteger(minMedia) || minMedia < 0) {
    throw new Error('--min-media must be a whole number');
  }
  const pair = generateKeyPairSync('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const keys: Keys = {
    secret: randomBytes(32).toString('hex'),
    privateKeyPem: pair.privateKey,
  };
  const connection = await freshTarget();
  const workDir = mkdtempSync(join(tmpdir(), 'yekora-drill-'));
  const gzFile = join(workDir, 'dump.sql.gz');
  const gcmFile = join(workDir, `backup_${source}.sql.gz.enc`);
  const hybFile = join(workDir, `backup_${source}.sql.gz.hyb`);
  try {
    const started = Date.now();
    const createdAtMs = Date.now();
    await dump(gzFile);
    await encryptToFile(createReadStream(gzFile), gcmFile, keys.secret!);
    await encryptHybridToFile(
      createReadStream(gzFile),
      hybFile,
      pair.publicKey,
      createdAtMs
    );
    const backedUp = Date.now();

    const hybHeader = readHybHeader(headOf(hybFile))!;
    const tamperChecks = await Promise.all([
      refusedWhenAltered(
        gcmFile,
        insideCiphertext(GCM_HEADER_BYTES, statSync(gcmFile).size),
        keys,
        workDir
      ),
      refusedWhenAltered(
        hybFile,
        insideCiphertext(hybHeader.headerBytes, statSync(hybFile).size),
        keys,
        workDir
      ),
      // The last byte of createdAt, inside the header the GCM authenticates.
      refusedWhenAltered(hybFile, 13 + 7, keys, workDir),
    ]);

    const restoreStarted = Date.now();
    await restore(hybFile, keys);
    const restoreElapsedMs = Date.now() - restoreStarted;

    const expected = await rowCounts(connection, source);
    const actual = await rowCounts(connection, target);
    const rowCountParity =
      expected.size > 0 &&
      actual.size === expected.size &&
      [...expected].every(([table, rows]) => actual.get(table) === rows);
    const [sourceMedia, restoredMedia, sourcePrint, targetPrint] =
      await Promise.all([
        verifyMediaBlobs(connection, source),
        verifyMediaBlobs(connection, target),
        fingerprintOf(connection, source),
        fingerprintOf(connection, target),
      ]);
    const code = evaluateRestoreDrill({
      tamperRejected: tamperChecks.every(Boolean),
      rowCountParity,
      sourceMediaCount: sourceMedia.count,
      restoredMediaCount: restoredMedia.count,
      minMedia,
      mediaDigestMismatches: restoredMedia.mismatches,
      schemaFingerprintMatch: sourcePrint === targetPrint,
      restoreElapsedMs,
    });
    console.log(
      `[TAMPER] GCM ciphertext ${tamperChecks[0]} · HYB ciphertext ${tamperChecks[1]} · HYB createdAt ${tamperChecks[2]} (true = refused by the tag, nothing written)`
    );
    console.log(
      `[ROWS] ${expected.size} tables in ${source}, ${actual.size} in ${target} · same row counts ${rowCountParity}`
    );
    console.log(
      `[MEDIA] ${restoredMedia.count} of ${sourceMedia.count} images (minimum ${minMedia}) · ${restoredMedia.totalBytes} bytes · ${restoredMedia.mismatches} with another SHA-256`
    );
    console.log(`[PARITY] ${source} ${sourcePrint} · ${target} ${targetPrint}`);
    console.log(
      `[RTO] backup ${seconds(backedUp - started)} s · decrypt + restore ${seconds(restoreElapsedMs)} s (budget ${seconds(RTO_BUDGET_MS)} s) · sizes GCM ${statSync(gcmFile).size} · HYB ${statSync(hybFile).size} bytes`
    );
    console.log(`[${code}]`);
    if (code !== 'DR_DRILL_CERTIFIED') throw new Error(code);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    await connection.end();
  }
}

if (!process.argv.includes('--rehearse') && !fromFile) {
  console.error(
    'usage: bun scripts/restoreDbBackup.ts --rehearse [--min-media <n>] | --from <backup> [--expect-tables <n>]'
  );
  process.exit(2);
}
try {
  await (fromFile ? restoreFrom(fromFile) : rehearse());
} catch (error: unknown) {
  console.error(
    `[FAIL] ${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}
