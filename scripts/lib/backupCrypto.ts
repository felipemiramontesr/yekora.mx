/**
 * Authenticated encryption of database backups (FC 010 · YekoraALE · OWASP A02, truth table
 * T1.3: DecryptionAllowed ⟺ K ∧ T).
 *
 * File format `YEKORA_GCM_V1`:
 *
 *   magic `YEKORA_GCM_V1` (13 B) · scrypt salt (16 B) · IV (12 B) · ciphertext · GCM tag (16 B)
 *
 * The tag goes last so a dump of any size is encrypted and decrypted as a stream, never held
 * in memory. The key is `scrypt(secret, salt, 32)` with N 16384, r 8, p 1: the secret stays
 * the same `DB_BACKUP_ENCRYPTION_KEY` the openssl CBC backups used, and each file gets its own
 * salt and therefore its own key.
 *
 * A streamed GCM decryption emits plaintext before the tag at the end can be checked, so
 * nothing here hands plaintext to a consumer that acts on it: {@link decryptToFile} writes to a
 * file and deletes it unless the tag verifies, and the restore loads only from that file.
 * Earlier backups (`Salted__`, openssl `aes-256-cbc -pbkdf2`) stay readable through openssl;
 * {@link isGcmBackup} tells the two apart.
 *
 * FC 090 adds the hybrid format `YEKORA_HYB_V1` of the hourly backup, which the server encrypts
 * with a public key only, so the server can write backups it cannot read:
 *
 *   magic `YEKORA_HYB_V1` (13 B) · createdAt uint64BE (8 B, epoch ms UTC taken before the dump)
 *   · key length uint16BE (2 B) · RSA-OAEP-SHA256(random AES-256 key) · IV (12 B) · ciphertext
 *   · GCM tag (16 B)
 *
 * The whole header, `createdAt` included, is the additional authenticated data of the GCM: a
 * changed byte anywhere in it fails the tag, so the age of a backup cannot be forged without the
 * restore noticing (FC 090 T0.2, T1.1 T).
 *
 * @module
 */
import {
  constants,
  createCipheriv,
  createDecipheriv,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  scryptSync,
  type CipherGCM,
  type DecipherGCM,
} from 'node:crypto';
import { createReadStream, createWriteStream, rmSync } from 'node:fs';
import { Transform, Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

/** First bytes of every authenticated backup. */
export const BACKUP_MAGIC = Buffer.from('YEKORA_GCM_V1', 'ascii');

/** First bytes of every hybrid (public key) backup, FC 090. */
export const HYB_MAGIC = Buffer.from('YEKORA_HYB_V1', 'ascii');

const SALT_BYTES = 16;
const IV_BYTES = 12;
/** Length of the GCM tag that closes every authenticated backup. */
export const TAG_BYTES = 16;
/** Length of the `YEKORA_GCM_V1` header: magic, salt and IV. */
export const GCM_HEADER_BYTES = BACKUP_MAGIC.length + SALT_BYTES + IV_BYTES;
const HEADER_BYTES = GCM_HEADER_BYTES;
// Magic, createdAt (8 B) and the length of the wrapped key (2 B).
const HYB_FIXED_BYTES = HYB_MAGIC.length + 8 + 2;
const OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
// mysqldump writes this line last; a dump without it was cut short.
const DUMP_COMPLETED = '-- Dump completed';

/** 256-bit key of one file, from the shared secret and that file's salt. */
function deriveKey(secret: string, salt: Buffer): Buffer {
  if (secret.length === 0) throw new Error('backup key is empty');
  return scryptSync(secret, salt, 32, SCRYPT_PARAMS);
}

/**
 * Whether a file starts with the `YEKORA_GCM_V1` magic, i.e. is an authenticated backup and not
 * a legacy openssl one.
 *
 * @param head - First bytes of the file (at least 13 to match).
 */
export function isGcmBackup(head: Buffer): boolean {
  return head.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC);
}

/**
 * Whether a file starts with the `YEKORA_HYB_V1` magic, i.e. is an hourly backup encrypted with
 * the public key.
 *
 * @param head - First bytes of the file (at least 13 to match).
 */
export function isHybBackup(head: Buffer): boolean {
  return head.subarray(0, HYB_MAGIC.length).equals(HYB_MAGIC);
}

/** What the clear header of a `YEKORA_HYB_V1` file says. */
export interface HybHeader {
  /** When the server took the backup: epoch ms UTC, read before the dump. */
  createdAtMs: number;
  /** Length of the header, which is also the offset of the first byte of ciphertext. */
  headerBytes: number;
}

/**
 * Reads the clear header of a `YEKORA_HYB_V1` file. It needs no key: the hourly check reads the
 * age of a backup from here, and only a restore proves the header is authentic (FC 090 T0.2).
 *
 * @param head - First bytes of the file.
 * @returns The header, or null while fewer bytes than the header arrived; throws when the bytes
 *   are not a hybrid backup or the header is malformed.
 */
export function readHybHeader(head: Buffer): HybHeader | null {
  if (head.length < HYB_FIXED_BYTES) return null;
  if (!isHybBackup(head)) throw new Error('not a YEKORA_HYB_V1 backup');
  const createdAtMs = Number(head.readBigUInt64BE(HYB_MAGIC.length));
  if (!Number.isSafeInteger(createdAtMs)) {
    throw new Error('backup header has an invalid createdAt');
  }
  const keyBytes = head.readUInt16BE(HYB_MAGIC.length + 8);
  if (keyBytes === 0) throw new Error('backup header has no wrapped key');
  const headerBytes = HYB_FIXED_BYTES + keyBytes + IV_BYTES;
  return head.length < headerBytes ? null : { createdAtMs, headerBytes };
}

/** Stream that writes `header`, then the ciphertext of what passes through, then the GCM tag. */
function sealingStream(cipher: CipherGCM, header: Buffer): Transform {
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      done(null, cipher.update(chunk));
    },
    flush(done) {
      this.push(cipher.final());
      done(null, cipher.getAuthTag());
    },
  });
  stream.push(header);
  return stream;
}

/**
 * Stream that turns plaintext into a `YEKORA_GCM_V1` file: header first, tag last.
 *
 * @param secret - Backup secret; fails when empty.
 */
export function createEncryptStream(secret: string): Transform {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret, salt), iv, {
    authTagLength: TAG_BYTES,
  });
  return sealingStream(cipher, Buffer.concat([BACKUP_MAGIC, salt, iv]));
}

/**
 * Stream that turns plaintext into a `YEKORA_HYB_V1` file (FC 090): a fresh AES-256 key wrapped
 * with RSA-OAEP-SHA256 for the public key, and the whole header bound as AAD.
 *
 * @param publicKeyPem - The RSA public key, PEM; the private one never reaches the server.
 * @param createdAtMs - When the backup was taken (epoch ms UTC), read before the dump.
 */
export function createHybridEncryptStream(
  publicKeyPem: string,
  createdAtMs: number
): Transform {
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0) {
    throw new Error('createdAt must be a non-negative epoch in ms');
  }
  const key = randomBytes(32);
  const iv = randomBytes(IV_BYTES);
  const wrapped = publicEncrypt({ key: publicKeyPem, ...OAEP }, key);
  const fixed = Buffer.alloc(10);
  fixed.writeBigUInt64BE(BigInt(createdAtMs), 0);
  fixed.writeUInt16BE(wrapped.length, 8);
  const header = Buffer.concat([HYB_MAGIC, fixed, wrapped, iv]);
  const cipher = createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(header);
  return sealingStream(cipher, header);
}

/** Decipher for a file whose 41-byte header (magic, salt, IV) is `head`. */
function openHeader(head: Buffer, secret: string): DecipherGCM {
  if (!isGcmBackup(head)) throw new Error('not a YEKORA_GCM_V1 backup');
  const salt = head.subarray(
    BACKUP_MAGIC.length,
    BACKUP_MAGIC.length + SALT_BYTES
  );
  const iv = head.subarray(BACKUP_MAGIC.length + SALT_BYTES, HEADER_BYTES);
  return createDecipheriv('aes-256-gcm', deriveKey(secret, salt), iv, {
    authTagLength: TAG_BYTES,
  });
}

/** The decipher of a file and the length of its header, once enough of it arrived; null to wait. */
type HeaderOpener = (
  pending: Buffer
) => { decipher: DecipherGCM; headerBytes: number } | null;

/**
 * Stream that decrypts an authenticated backup whose header `open` reads. It ends with an error,
 * after emitting the plaintext, when the key is wrong or a single bit changed, so its output may
 * only be trusted once the stream finished cleanly.
 */
function decryptingStream(open: HeaderOpener): Transform {
  let pending = Buffer.alloc(0);
  let decipher: DecipherGCM | undefined;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      pending = Buffer.concat([pending, chunk]);
      if (decipher === undefined) {
        let opened: ReturnType<HeaderOpener>;
        try {
          opened = open(pending);
        } catch (error: unknown) {
          return done(error as Error);
        }
        if (opened === null) return done();
        decipher = opened.decipher;
        pending = pending.subarray(opened.headerBytes);
      }
      // The last 16 bytes seen so far may be the tag: they are held back until the end.
      const ready = pending.length - TAG_BYTES;
      if (ready <= 0) return done();
      const plain = decipher.update(pending.subarray(0, ready));
      pending = pending.subarray(ready);
      done(null, plain);
    },
    flush(done) {
      if (decipher === undefined || pending.length !== TAG_BYTES) {
        return done(new Error('backup is truncated'));
      }
      decipher.setAuthTag(pending);
      try {
        done(null, decipher.final());
      } catch {
        done(
          new Error('backup failed authentication: wrong key or altered file')
        );
      }
    },
  });
}

/**
 * Stream that decrypts a `YEKORA_GCM_V1` file. It ends with an error, after emitting the
 * plaintext, when the key is wrong or a single bit changed (T1.3 rows ⊤⊥, ⊥⊤, ⊥⊥), so its
 * output may only be trusted once the stream finished cleanly.
 *
 * @param secret - Backup secret; fails when empty.
 */
export function createDecryptStream(secret: string): Transform {
  return decryptingStream((pending) =>
    pending.length < HEADER_BYTES
      ? null
      : { decipher: openHeader(pending, secret), headerBytes: HEADER_BYTES }
  );
}

/**
 * Stream that decrypts a `YEKORA_HYB_V1` file with the private key (FC 090). Like
 * {@link createDecryptStream}, its output may only be trusted once it finished cleanly: a changed
 * byte of the ciphertext or of the header (its `createdAt` included) fails the tag.
 *
 * @param privateKeyPem - The RSA private key, PEM; it stays with the owner.
 */
export function createHybridDecryptStream(privateKeyPem: string): Transform {
  return decryptingStream((pending) => {
    const header = readHybHeader(pending);
    if (header === null) return null;
    const ivStart = header.headerBytes - IV_BYTES;
    const key = privateDecrypt(
      { key: privateKeyPem, ...OAEP },
      pending.subarray(HYB_FIXED_BYTES, ivStart)
    );
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      pending.subarray(ivStart, header.headerBytes),
      { authTagLength: TAG_BYTES }
    );
    decipher.setAAD(pending.subarray(0, header.headerBytes));
    return { decipher, headerBytes: header.headerBytes };
  });
}

/**
 * Encrypts a stream (the gzipped dump) into `outFile`.
 *
 * @param input - Plaintext source.
 * @param outFile - Destination file, created or replaced.
 * @param secret - Backup secret.
 */
export async function encryptToFile(
  input: Readable,
  outFile: string,
  secret: string
): Promise<void> {
  await pipeline(
    input,
    createEncryptStream(secret),
    createWriteStream(outFile)
  );
}

/**
 * Encrypts a stream (the gzipped dump) into a `YEKORA_HYB_V1` file (FC 090).
 *
 * @param input - Plaintext source.
 * @param outFile - Destination file, created or replaced.
 * @param publicKeyPem - The RSA public key, PEM.
 * @param createdAtMs - When the backup was taken (epoch ms UTC), read before the dump.
 */
export async function encryptHybridToFile(
  input: Readable,
  outFile: string,
  publicKeyPem: string,
  createdAtMs: number
): Promise<void> {
  await pipeline(
    input,
    createHybridEncryptStream(publicKeyPem, createdAtMs),
    createWriteStream(outFile)
  );
}

/** Runs a decrypting stream from one file into another, deleting the output unless it verified. */
async function decryptStreamToFile(
  inFile: string,
  outFile: string,
  decrypt: Transform
): Promise<void> {
  try {
    await pipeline(
      createReadStream(inFile),
      decrypt,
      createWriteStream(outFile)
    );
  } catch (error: unknown) {
    rmSync(outFile, { force: true });
    throw error;
  }
}

/**
 * Decrypts `inFile` into `outFile` and keeps it only when the tag verifies; on any failure the
 * partial output is deleted and the error is rethrown. Nothing reads `outFile` before this
 * resolves, so no unauthenticated byte ever reaches the database.
 *
 * @param inFile - `YEKORA_GCM_V1` file.
 * @param outFile - Destination of the plaintext (the gzipped dump).
 * @param secret - Backup secret.
 */
export async function decryptToFile(
  inFile: string,
  outFile: string,
  secret: string
): Promise<void> {
  await decryptStreamToFile(inFile, outFile, createDecryptStream(secret));
}

/**
 * Decrypts a `YEKORA_HYB_V1` file into `outFile` and keeps it only when the tag verifies, the
 * header and its `createdAt` included; on any failure the partial output is deleted and the
 * error is rethrown (FC 090 T2.1).
 *
 * @param inFile - `YEKORA_HYB_V1` file.
 * @param outFile - Destination of the plaintext (the gzipped dump).
 * @param privateKeyPem - The RSA private key, PEM.
 */
export async function decryptHybridToFile(
  inFile: string,
  outFile: string,
  privateKeyPem: string
): Promise<void> {
  await decryptStreamToFile(
    inFile,
    outFile,
    createHybridDecryptStream(privateKeyPem)
  );
}

/**
 * Verifies a backup end to end without writing it anywhere: it must authenticate, gunzip and end
 * with mysqldump's completion line. The production workflow runs this before any migration.
 *
 * @param inFile - `YEKORA_GCM_V1` file.
 * @param secret - Backup secret.
 */
export async function verifyBackup(
  inFile: string,
  secret: string
): Promise<void> {
  let tail = '';
  await pipeline(
    createReadStream(inFile),
    createDecryptStream(secret),
    createGunzip(),
    new Writable({
      write(chunk: Buffer, _encoding, done) {
        tail = (tail + chunk.toString('utf8')).slice(-300);
        done();
      },
    })
  );
  if (!tail.includes(DUMP_COMPLETED)) {
    throw new Error('backup does not end with a complete dump');
  }
}
