/**
 * The gates of the disaster-recovery drill (FC 090 · K-50, S06): whether a restore rehearsal is
 * certified (T1.1 RestoreIntegrityGate) and whether the newest real backup meets the recovery
 * point objective (T1.2 RpoComplianceGate), and the names and retention of the hourly backups.
 * Each gate answers with the first input that fails, in the order of its table. Pure, except
 * {@link verifyMediaBlobs}, which reads one schema.
 *
 * @module
 */
import type mysql from 'mysql2/promise';

/** Recovery time objective: decrypting and loading a backup takes 15 minutes at most. */
export const RTO_BUDGET_MS = 900_000;

/** Recovery point objective: the newest real backup is one hour old at most. */
export const RPO_BUDGET_MS = 3_600_000;

/** How far ahead of the runner the clock of the server may run before its backup is refused. */
export const RPO_MAX_FUTURE_SKEW_MS = 300_000;

/** The rows of T1.1 as the machine names them. */
export type RestoreDrillCode =
  | 'DR_DRILL_CERTIFIED'
  | 'DR_TAMPER_GUARD_FAILED'
  | 'DR_ROW_COUNT_MISMATCH'
  | 'DR_MEDIA_INTEGRITY_FAILED'
  | 'DR_SCHEMA_DRIFT'
  | 'DR_RTO_EXCEEDED';

/** What a rehearsal measured, as T1.1 reads it. */
export interface RestoreDrillEvidence {
  /** T: the backup with one byte flipped was refused by its tag before reaching the database. */
  tamperRejected: boolean;
  /** C: the same tables (at least one) with the same row counts in source and copy. */
  rowCountParity: boolean;
  /** Rows of `media_blobs` in the source. */
  sourceMediaCount: number;
  /** Rows of `media_blobs` in the restored copy. */
  restoredMediaCount: number;
  /** The fewest blobs the drill must carry (`--min-media`). */
  minMedia: number;
  /** Restored blobs whose SHA-256 differs from their key. */
  mediaDigestMismatches: number;
  /** P: the structural fingerprint of the copy equals the source's. */
  schemaFingerprintMatch: boolean;
  /** R: how long decrypting and loading took, in ms. */
  restoreElapsedMs: number;
}

/**
 * T1.1 · RestoreIntegrityGate(T, C, M, P, R): whether a restore rehearsal is certified.
 *
 * @param evidence - What the rehearsal measured.
 * @returns The row of the table that applies.
 */
export function evaluateRestoreDrill(
  evidence: RestoreDrillEvidence
): RestoreDrillCode {
  if (!evidence.tamperRejected) return 'DR_TAMPER_GUARD_FAILED';
  if (!evidence.rowCountParity) return 'DR_ROW_COUNT_MISMATCH';
  const mediaIntact =
    evidence.restoredMediaCount === evidence.sourceMediaCount &&
    evidence.restoredMediaCount >= evidence.minMedia &&
    evidence.mediaDigestMismatches === 0;
  if (!mediaIntact) return 'DR_MEDIA_INTEGRITY_FAILED';
  if (!evidence.schemaFingerprintMatch) return 'DR_SCHEMA_DRIFT';
  const withinBudget =
    evidence.restoreElapsedMs >= 0 &&
    evidence.restoreElapsedMs <= RTO_BUDGET_MS;
  return withinBudget ? 'DR_DRILL_CERTIFIED' : 'DR_RTO_EXCEEDED';
}

/** The rows of T1.2 as the machine names them. */
export type RpoCode =
  'DR_RPO_COMPLIANT' | 'DR_NO_BACKUP_EVIDENCE' | 'DR_RPO_EXCEEDED';

/**
 * The age of a backup by the clock of the runner against the `createdAt` of its header, never by
 * when it was downloaded (FC 090 T0.2). A server clock up to five minutes ahead reads as age 0;
 * further ahead, the age stays negative and T1.2 F fails.
 *
 * @param runnerNowUtcMs - Now, by the runner's clock (epoch ms UTC).
 * @param createdAtMs - The `createdAt` of the backup's header (epoch ms UTC).
 * @returns The age in ms.
 */
export function computeBackupAgeMs(
  runnerNowUtcMs: number,
  createdAtMs: number
): number {
  const rawAgeMs = runnerNowUtcMs - createdAtMs;
  return rawAgeMs < 0 && rawAgeMs >= -RPO_MAX_FUTURE_SKEW_MS ? 0 : rawAgeMs;
}

/**
 * T1.2 · RpoComplianceGate(B, F): whether the newest real backup meets the objective.
 *
 * @param inputs - B: a valid backup exists; its age from {@link computeBackupAgeMs}.
 * @returns The row of the table that applies.
 */
export function evaluateRpoCompliance(inputs: {
  hasValidBackup: boolean;
  backupAgeMs: number;
}): RpoCode {
  if (!inputs.hasValidBackup) return 'DR_NO_BACKUP_EVIDENCE';
  return inputs.backupAgeMs >= 0 && inputs.backupAgeMs <= RPO_BUDGET_MS
    ? 'DR_RPO_COMPLIANT'
    : 'DR_RPO_EXCEEDED';
}

/** How many hourly backups stay on the server: two days. */
export const HOURLY_BACKUPS_KEPT = 48;

/** The smallest hourly backup that can hold a dump: a smaller one is not evidence (B). */
const MIN_BACKUP_BYTES = 1024;

/** `yekora_<createdAt as compact ISO UTC, ms>.sql.gz.hyb`, the only name an hourly backup has. */
const HOURLY_NAME =
  /^yekora_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})\.(\d{3})Z\.sql\.gz\.hyb$/;

/**
 * The name of the hourly backup made at `createdAtMs` (FC 090 T0.2): its createdAt, so the name
 * and the header say the same instant.
 *
 * @param createdAtMs - The createdAt of its header (epoch ms UTC).
 * @returns For example `yekora_20261205T130000.000Z.sql.gz.hyb`.
 */
export function hourlyBackupName(createdAtMs: number): string {
  const iso = new Date(createdAtMs).toISOString().replaceAll(/[-:]/g, '');
  return `yekora_${iso}.sql.gz.hyb`;
}

/**
 * The createdAt a file name states.
 *
 * @param name - A file name, without folders.
 * @returns Epoch ms UTC, or null when it is not the name of an hourly backup.
 */
export function createdAtOfName(name: string): number | null {
  const parts = HOURLY_NAME.exec(name);
  if (parts === null) return null;
  const [year, month, day, hour, minute, second, ms] = parts
    .slice(1)
    .map(Number);
  const createdAtMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  // A date that does not exist (month 13, February 30) is not a name this script wrote.
  return hourlyBackupName(createdAtMs) === name ? createdAtMs : null;
}

/**
 * The hourly backups of a folder listing, oldest first; anything else is ignored.
 *
 * @param names - File names, without folders.
 * @returns The hourly backups, by createdAt.
 */
export function hourlyBackups(names: readonly string[]): string[] {
  return names
    .filter((name) => createdAtOfName(name) !== null)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * The hourly backups beyond the newest {@link HOURLY_BACKUPS_KEPT}, which the cron deletes.
 *
 * @param names - File names of the backup folder.
 * @returns The ones to delete, oldest first.
 */
export function backupsToPrune(names: readonly string[]): string[] {
  const backups = hourlyBackups(names);
  return backups.slice(0, Math.max(0, backups.length - HOURLY_BACKUPS_KEPT));
}

/** What the clear part of a downloaded hourly backup says, as T1.2 reads it. */
export interface HourlyBackupEvidence {
  /** Its file name. */
  name: string;
  /** Its size in bytes. */
  size: number;
  /** The createdAt of its `YEKORA_HYB_V1` header; null when it has no valid header. */
  headerCreatedAtMs: number | null;
}

/** The verdict of T1.2 on the newest hourly backup, with what it measured. */
export interface RpoAssessment {
  /** The row of T1.2. */
  code: RpoCode;
  /** Why B is false; absent when it is true. */
  reason?: string;
  /** The createdAt of the backup, when B is true. */
  createdAtMs?: number;
  /** Its age by the runner's clock, when B is true. */
  ageMs?: number;
}

/**
 * T1.2 on the newest hourly backup (FC 090 T0.2, T2.4). B: a file exists, holds at least 1 KB,
 * carries a `YEKORA_HYB_V1` header and its name states the same createdAt as that header. F: its
 * age by the runner's clock against that createdAt ({@link computeBackupAgeMs}), never by when it
 * was downloaded.
 *
 * @param evidence - The newest backup, or null when the server holds none.
 * @param runnerNowUtcMs - Now, by the runner's clock (epoch ms UTC).
 * @returns The verdict and what it measured.
 */
export function assessHourlyBackup(
  evidence: HourlyBackupEvidence | null,
  runnerNowUtcMs: number
): RpoAssessment {
  const reason = backupEvidenceGap(evidence);
  if (reason !== null) {
    return {
      code: evaluateRpoCompliance({ hasValidBackup: false, backupAgeMs: 0 }),
      reason,
    };
  }
  const createdAtMs = evidence!.headerCreatedAtMs!;
  const ageMs = computeBackupAgeMs(runnerNowUtcMs, createdAtMs);
  return {
    code: evaluateRpoCompliance({ hasValidBackup: true, backupAgeMs: ageMs }),
    createdAtMs,
    ageMs,
  };
}

/** Why a backup is no evidence (B false), or null when it is. */
function backupEvidenceGap(evidence: HourlyBackupEvidence | null) {
  if (evidence === null) return 'no hourly backup on the server';
  if (evidence.size < MIN_BACKUP_BYTES) return 'the backup is under 1 KB';
  if (evidence.headerCreatedAtMs === null)
    return 'the file has no YEKORA_HYB_V1 header';
  const named = createdAtOfName(evidence.name);
  if (named === null) return 'the file name is not an hourly backup name';
  return named === evidence.headerCreatedAtMs
    ? null
    : 'the name and the header state different createdAt';
}

/** What the images of one schema hold. */
export interface MediaCheck {
  /** Rows of `media_blobs`; 0 when the schema has no such table (a backup older than 006). */
  count: number;
  /** Bytes of all the images. */
  totalBytes: number;
  /** Images whose SHA-256 differs from their key. */
  mismatches: number;
}

/**
 * Checks every image of a schema: the SHA-256 of `media_data` must equal its key `sha256`
 * (migration 006). The server hashes the bytes, so no image is held in memory here.
 *
 * @param connection - A connection to the server of the schema.
 * @param schema - The schema to check.
 * @returns Its count, its bytes and how many images no longer match their key.
 */
export async function verifyMediaBlobs(
  connection: Pick<mysql.Connection, 'query'>,
  schema: string
): Promise<MediaCheck> {
  const [tables] = await connection.query<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'media_blobs'",
    [schema]
  );
  if (Number(tables[0].total) === 0) {
    return { count: 0, totalBytes: 0, mismatches: 0 };
  }
  const [[row]] = await connection.query<mysql.RowDataPacket[]>(
    'SELECT COUNT(*) AS count, COALESCE(SUM(OCTET_LENGTH(media_data)), 0) AS totalBytes, COALESCE(SUM(SHA2(media_data, 256) <> sha256), 0) AS mismatches FROM ??.media_blobs',
    [schema]
  );
  return {
    count: Number(row.count),
    totalBytes: Number(row.totalBytes),
    mismatches: Number(row.mismatches),
  };
}
