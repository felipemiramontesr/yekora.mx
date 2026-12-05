// scripts/hourlyBackup.ts
import { spawn } from "node:child_process";
import {
  chmodSync,
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync as rmSync2,
  statSync
} from "node:fs";
import { basename, isAbsolute, join, sep } from "node:path";
import { createGzip } from "node:zlib";

// scripts/lib/backupCrypto.ts
import {
  constants,
  createCipheriv,
  createDecipheriv,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  scryptSync
} from "node:crypto";
import { createReadStream, createWriteStream, rmSync } from "node:fs";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
var BACKUP_MAGIC = Buffer.from("YEKORA_GCM_V1", "ascii");
var HYB_MAGIC = Buffer.from("YEKORA_HYB_V1", "ascii");
var SALT_BYTES = 16;
var IV_BYTES = 12;
var TAG_BYTES = 16;
var GCM_HEADER_BYTES = BACKUP_MAGIC.length + SALT_BYTES + IV_BYTES;
var HYB_FIXED_BYTES = HYB_MAGIC.length + 8 + 2;
var OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" };
function isHybBackup(head) {
  return head.subarray(0, HYB_MAGIC.length).equals(HYB_MAGIC);
}
function readHybHeader(head) {
  if (head.length < HYB_FIXED_BYTES)
    return null;
  if (!isHybBackup(head))
    throw new Error("not a YEKORA_HYB_V1 backup");
  const createdAtMs = Number(head.readBigUInt64BE(HYB_MAGIC.length));
  if (!Number.isSafeInteger(createdAtMs)) {
    throw new Error("backup header has an invalid createdAt");
  }
  const keyBytes = head.readUInt16BE(HYB_MAGIC.length + 8);
  if (keyBytes === 0)
    throw new Error("backup header has no wrapped key");
  const headerBytes = HYB_FIXED_BYTES + keyBytes + IV_BYTES;
  return head.length < headerBytes ? null : { createdAtMs, headerBytes };
}
function sealingStream(cipher, header) {
  const stream = new Transform({
    transform(chunk, _encoding, done) {
      done(null, cipher.update(chunk));
    },
    flush(done) {
      this.push(cipher.final());
      done(null, cipher.getAuthTag());
    }
  });
  stream.push(header);
  return stream;
}
function createHybridEncryptStream(publicKeyPem, createdAtMs) {
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0) {
    throw new Error("createdAt must be a non-negative epoch in ms");
  }
  const key = randomBytes(32);
  const iv = randomBytes(IV_BYTES);
  const wrapped = publicEncrypt({ key: publicKeyPem, ...OAEP }, key);
  const fixed = Buffer.alloc(10);
  fixed.writeBigUInt64BE(BigInt(createdAtMs), 0);
  fixed.writeUInt16BE(wrapped.length, 8);
  const header = Buffer.concat([HYB_MAGIC, fixed, wrapped, iv]);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: TAG_BYTES
  });
  cipher.setAAD(header);
  return sealingStream(cipher, header);
}
async function encryptHybridToFile(input, outFile, publicKeyPem, createdAtMs) {
  await pipeline(input, createHybridEncryptStream(publicKeyPem, createdAtMs), createWriteStream(outFile));
}

// scripts/lib/drDrill.ts
var RPO_BUDGET_MS = 3600000;
var RPO_MAX_FUTURE_SKEW_MS = 300000;
function computeBackupAgeMs(runnerNowUtcMs, createdAtMs) {
  const rawAgeMs = runnerNowUtcMs - createdAtMs;
  return rawAgeMs < 0 && rawAgeMs >= -RPO_MAX_FUTURE_SKEW_MS ? 0 : rawAgeMs;
}
function evaluateRpoCompliance(inputs) {
  if (!inputs.hasValidBackup)
    return "DR_NO_BACKUP_EVIDENCE";
  return inputs.backupAgeMs >= 0 && inputs.backupAgeMs <= RPO_BUDGET_MS ? "DR_RPO_COMPLIANT" : "DR_RPO_EXCEEDED";
}
var HOURLY_BACKUPS_KEPT = 48;
var MIN_BACKUP_BYTES = 1024;
var HOURLY_NAME = /^yekora_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})\.(\d{3})Z\.sql\.gz\.hyb$/;
function hourlyBackupName(createdAtMs) {
  const iso = new Date(createdAtMs).toISOString().replaceAll(/[-:]/g, "");
  return `yekora_${iso}.sql.gz.hyb`;
}
function createdAtOfName(name) {
  const parts = HOURLY_NAME.exec(name);
  if (parts === null)
    return null;
  const [year, month, day, hour, minute, second, ms] = parts.slice(1).map(Number);
  const createdAtMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  return hourlyBackupName(createdAtMs) === name ? createdAtMs : null;
}
function hourlyBackups(names) {
  return names.filter((name) => createdAtOfName(name) !== null).sort((a, b) => a.localeCompare(b));
}
function backupsToPrune(names) {
  const backups = hourlyBackups(names);
  return backups.slice(0, Math.max(0, backups.length - HOURLY_BACKUPS_KEPT));
}
function assessHourlyBackup(evidence, runnerNowUtcMs) {
  const reason = backupEvidenceGap(evidence);
  if (reason !== null) {
    return {
      code: evaluateRpoCompliance({ hasValidBackup: false, backupAgeMs: 0 }),
      reason
    };
  }
  const createdAtMs = evidence.headerCreatedAtMs;
  const ageMs = computeBackupAgeMs(runnerNowUtcMs, createdAtMs);
  return {
    code: evaluateRpoCompliance({ hasValidBackup: true, backupAgeMs: ageMs }),
    createdAtMs,
    ageMs
  };
}
function backupEvidenceGap(evidence) {
  if (evidence === null)
    return "no hourly backup on the server";
  if (evidence.size < MIN_BACKUP_BYTES)
    return "the backup is under 1 KB";
  if (evidence.headerCreatedAtMs === null)
    return "the file has no YEKORA_HYB_V1 header";
  const named = createdAtOfName(evidence.name);
  if (named === null)
    return "the file name is not an hourly backup name";
  return named === evidence.headerCreatedAtMs ? null : "the name and the header state different createdAt";
}

// scripts/hourlyBackup.ts
function requiredEnv(name) {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set`);
  return value;
}
function exited(child) {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`mysqldump exited with code ${code}`)));
  });
}
function backupDir() {
  const dir = requiredEnv("BACKUP_DIR");
  if (!isAbsolute(dir))
    throw new Error("BACKUP_DIR must be an absolute path");
  if (dir.split(sep).includes("public_html") || dir.includes("/public_html")) {
    throw new Error("BACKUP_DIR must be outside public_html");
  }
  return dir;
}
async function backUp() {
  const dir = backupDir();
  const publicKeyPem = readFileSync(requiredEnv("BACKUP_PUBLIC_KEY"), "utf8");
  const createdAtMs = Date.now();
  const name = hourlyBackupName(createdAtMs);
  const partial = join(dir, `${name}.partial`);
  const dump = spawn(requiredEnv("MYSQLDUMP_BIN"), [
    "-h",
    requiredEnv("DB_HOST"),
    "-P",
    process.env.DB_PORT ?? "3306",
    "-u",
    requiredEnv("DB_USER"),
    "--single-transaction",
    "--routines",
    "--triggers",
    requiredEnv("DB_NAME")
  ], {
    env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD ?? "" },
    stdio: ["ignore", "pipe", "inherit"]
  });
  try {
    await Promise.all([
      encryptHybridToFile(dump.stdout.pipe(createGzip()), partial, publicKeyPem, createdAtMs),
      exited(dump)
    ]);
    if (statSync(partial).size < 1024)
      throw new Error("backup is suspiciously small (< 1 KB)");
    chmodSync(partial, 384);
    renameSync(partial, join(dir, name));
  } finally {
    rmSync2(partial, { force: true });
  }
  const pruned = backupsToPrune(readdirSync(dir));
  for (const old of pruned)
    rmSync2(join(dir, old), { force: true });
  console.log(`[OK] ${name} · ${statSync(join(dir, name)).size} bytes · ${pruned.length} older pruned`);
}
function evidenceOf(file) {
  const head = Buffer.alloc(4096);
  const fd = openSync(file, "r");
  let read;
  try {
    read = readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  let headerCreatedAtMs = null;
  try {
    headerCreatedAtMs = readHybHeader(head.subarray(0, read))?.createdAtMs ?? null;
  } catch {}
  return { name: basename(file), size: statSync(file).size, headerCreatedAtMs };
}
function verify(file) {
  const evidence = file ? evidenceOf(file) : null;
  const verdict = assessHourlyBackup(evidence, Date.now());
  const detail = verdict.reason ?? `createdAt ${new Date(verdict.createdAtMs).toISOString()} · age ${(verdict.ageMs / 60000).toFixed(1)} min (budget 60 min)`;
  console.log(`[T1.2] ${verdict.code} · ${evidence?.name ?? "none"} · ${detail}`);
  if (verdict.code !== "DR_RPO_COMPLIANT")
    process.exitCode = 1;
}
var verifyAt = process.argv.indexOf("--verify");
try {
  if (verifyAt === -1)
    await backUp();
  else
    verify(process.argv[verifyAt + 1]);
} catch (error) {
  console.error(`[FAIL] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
