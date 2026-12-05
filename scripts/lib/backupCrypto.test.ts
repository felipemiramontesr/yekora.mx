import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BACKUP_MAGIC,
  createDecryptStream,
  createEncryptStream,
  createHybridDecryptStream,
  createHybridEncryptStream,
  decryptHybridToFile,
  decryptToFile,
  encryptHybridToFile,
  encryptToFile,
  GCM_HEADER_BYTES,
  HYB_MAGIC,
  isGcmBackup,
  isHybBackup,
  readHybHeader,
  TAG_BYTES,
  verifyBackup,
} from './backupCrypto';

const SECRET =
  'a-64-character-secret-of-the-production-db-environment-0123456789';
const HEADER = 13 + 16 + 12;
const TAG = 16;

/** Runs bytes through a stream, delivered in chunks of `size`, and collects the output. */
async function through(
  stream: NodeJS.ReadWriteStream,
  bytes: Buffer,
  size = 64 * 1024
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const pieces: Buffer[] = [];
  for (let i = 0; i < bytes.length; i += size)
    pieces.push(bytes.subarray(i, i + size));
  await pipeline(
    Readable.from(pieces),
    stream,
    new Writable({
      write(chunk: Buffer, _encoding, done) {
        chunks.push(chunk);
        done();
      },
    })
  );
  return Buffer.concat(chunks);
}

const encrypt = (plain: Buffer, secret = SECRET) =>
  through(createEncryptStream(secret), plain);
const decrypt = (sealed: Buffer, secret = SECRET, size?: number) =>
  through(createDecryptStream(secret), sealed, size);

describe('YEKORA_GCM_V1 format', () => {
  it('starts with the magic, a fresh salt and IV, and ends with a 16-byte tag', async () => {
    const plain = Buffer.from('dump');
    const first = await encrypt(plain);
    const second = await encrypt(plain);
    expect(first.subarray(0, 13).toString('ascii')).toBe('YEKORA_GCM_V1');
    expect(first).toHaveLength(HEADER + plain.length + TAG);
    // Same secret and same text, yet another salt and IV: another key and another file.
    expect(first.subarray(13, HEADER).equals(second.subarray(13, HEADER))).toBe(
      false
    );
    expect(first.equals(second)).toBe(false);
  });

  it('tells authenticated backups from legacy openssl ones', () => {
    expect(isGcmBackup(Buffer.concat([BACKUP_MAGIC, randomBytes(28)]))).toBe(
      true
    );
    expect(isGcmBackup(Buffer.from('Salted__12345678'))).toBe(false);
    expect(isGcmBackup(Buffer.from('YEKORA'))).toBe(false);
  });
});

describe('T1.3 · DecryptionAllowed ⟺ K ∧ T', () => {
  it('K ⊤ T ⊤: decrypts exactly what was encrypted, whatever the chunk size', async () => {
    const plain = randomBytes(200_000);
    const sealed = await encrypt(plain);
    expect((await decrypt(sealed)).equals(plain)).toBe(true);
    // One byte at a time crosses every boundary: header, held-back tag, body.
    const small = randomBytes(100);
    expect((await decrypt(await encrypt(small), SECRET, 1)).equals(small)).toBe(
      true
    );
  });

  it('K ⊤ T ⊤: an empty plaintext round-trips too', async () => {
    const sealed = await encrypt(Buffer.alloc(0));
    expect(sealed).toHaveLength(HEADER + TAG);
    expect(await decrypt(sealed)).toHaveLength(0);
  });

  it('K ⊤ T ⊥: one flipped bit anywhere fails authentication', async () => {
    const sealed = await encrypt(randomBytes(1000));
    for (const offset of [HEADER + 10, sealed.length - 1, 20]) {
      const altered = Buffer.from(sealed);
      altered[offset] ^= 0x01;
      await expect(decrypt(altered)).rejects.toThrow(/failed authentication/);
    }
  });

  it('K ⊥ T ⊤: the wrong key fails authentication', async () => {
    const sealed = await encrypt(randomBytes(1000));
    await expect(decrypt(sealed, 'another-secret')).rejects.toThrow(
      /failed authentication/
    );
  });

  it('K ⊥: an empty key is refused before anything is encrypted or decrypted', async () => {
    expect(() => createEncryptStream('')).toThrow('backup key is empty');
    const sealed = await encrypt(randomBytes(10));
    await expect(decrypt(sealed, '')).rejects.toThrow('backup key is empty');
  });

  it('rejects a legacy or foreign file and a truncated one', async () => {
    await expect(
      decrypt(Buffer.from('Salted__' + 'x'.repeat(60)))
    ).rejects.toThrow('not a YEKORA_GCM_V1 backup');
    await expect(decrypt(Buffer.from('YEKORA_GCM'))).rejects.toThrow(
      'backup is truncated'
    );
    const sealed = await encrypt(randomBytes(1000));
    await expect(decrypt(sealed.subarray(0, HEADER + 5))).rejects.toThrow(
      'backup is truncated'
    );
  });
});

describe('files', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'yekora-crypto-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const dump = gzipSync(
    'CREATE TABLE products (id INT);\n-- Dump completed on 2026-10-19\n'
  );

  it('encrypts to a file, verifies it and decrypts it back', async () => {
    const sealed = join(dir, 'backup.sql.gz.enc');
    const opened = join(dir, 'backup.sql.gz');
    await encryptToFile(Readable.from([dump]), sealed, SECRET);
    expect(isGcmBackup(readFileSync(sealed))).toBe(true);
    await expect(verifyBackup(sealed, SECRET)).resolves.toBeUndefined();
    await decryptToFile(sealed, opened, SECRET);
    expect(readFileSync(opened).equals(dump)).toBe(true);
  });

  it('deletes the partial output when the file does not authenticate', async () => {
    const sealed = join(dir, 'backup.sql.gz.enc');
    const opened = join(dir, 'backup.sql.gz');
    await encryptToFile(Readable.from([randomBytes(5000)]), sealed, SECRET);
    await expect(decryptToFile(sealed, opened, 'wrong')).rejects.toThrow(
      /failed authentication/
    );
    expect(existsSync(opened)).toBe(false);
  });

  it('refuses a backup that authenticates but is not a complete dump', async () => {
    const sealed = join(dir, 'cut.sql.gz.enc');
    await encryptToFile(
      Readable.from([gzipSync('CREATE TABLE')]),
      sealed,
      SECRET
    );
    await expect(verifyBackup(sealed, SECRET)).rejects.toThrow(
      'backup does not end with a complete dump'
    );
  });

  it('refuses to verify an altered backup', async () => {
    const sealed = join(dir, 'backup.sql.gz.enc');
    await encryptToFile(Readable.from([dump]), sealed, SECRET);
    const altered = readFileSync(sealed);
    altered[altered.length - 1] ^= 0x80;
    writeFileSync(sealed, altered);
    await expect(verifyBackup(sealed, SECRET)).rejects.toThrow();
  });
});

/** A pair of RSA keys like the one of the hourly backup: the public key encrypts, the private one opens. */
const pemPair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
const KEYS = pemPair();
const CREATED_AT = Date.UTC(2026, 11, 5, 13, 0, 0, 123);
// Magic, createdAt, key length, a 2048-bit wrapped key and the IV.
const HYB_HEADER = 13 + 8 + 2 + 256 + 12;

const seal = (plain: Buffer, createdAt = CREATED_AT) =>
  through(createHybridEncryptStream(KEYS.publicKey, createdAt), plain);
const open = (sealed: Buffer, privateKey = KEYS.privateKey, size?: number) =>
  through(createHybridDecryptStream(privateKey), sealed, size);

describe('YEKORA_HYB_V1 format (FC 090 T2.1)', () => {
  it('exports the sizes the restore drill flips a byte between', () => {
    expect(GCM_HEADER_BYTES).toBe(HEADER);
    expect(TAG_BYTES).toBe(TAG);
  });

  it('writes the magic, the createdAt in clear, the wrapped key and the IV, then the ciphertext and the tag', async () => {
    const plain = Buffer.from('dump');
    const sealed = await seal(plain);
    expect(sealed.subarray(0, 13).toString('ascii')).toBe('YEKORA_HYB_V1');
    expect(isHybBackup(sealed)).toBe(true);
    expect(isGcmBackup(sealed)).toBe(false);
    expect(readHybHeader(sealed)).toEqual({
      createdAtMs: CREATED_AT,
      headerBytes: HYB_HEADER,
    });
    expect(sealed).toHaveLength(HYB_HEADER + plain.length + TAG);
    // A fresh AES key and IV every time.
    expect(sealed.equals(await seal(plain))).toBe(false);
  });

  it('reads no header from too few bytes, and refuses a foreign or malformed one', async () => {
    const sealed = await seal(Buffer.from('dump'));
    expect(readHybHeader(sealed.subarray(0, 22))).toBeNull();
    expect(readHybHeader(sealed.subarray(0, 100))).toBeNull();
    expect(() =>
      readHybHeader(Buffer.concat([BACKUP_MAGIC, randomBytes(28)]))
    ).toThrow('not a YEKORA_HYB_V1 backup');
    const late = Buffer.from(sealed);
    late.writeBigUInt64BE(BigInt(2) ** BigInt(63), 13);
    expect(() => readHybHeader(late)).toThrow('invalid createdAt');
    const keyless = Buffer.from(sealed);
    keyless.writeUInt16BE(0, 21);
    expect(() => readHybHeader(keyless)).toThrow('no wrapped key');
    expect(isHybBackup(Buffer.concat([HYB_MAGIC, randomBytes(4)]))).toBe(true);
  });

  it('refuses a createdAt that is not a non-negative epoch in ms', () => {
    for (const createdAt of [-1, 1.5, Number.NaN]) {
      expect(() =>
        createHybridEncryptStream(KEYS.publicKey, createdAt)
      ).toThrow('createdAt must be a non-negative epoch in ms');
    }
  });

  it('opens with the private key exactly what was sealed, whatever the chunk size', async () => {
    const plain = randomBytes(200_000);
    expect((await open(await seal(plain))).equals(plain)).toBe(true);
    const small = randomBytes(100);
    expect(
      (await open(await seal(small), KEYS.privateKey, 1)).equals(small)
    ).toBe(true);
  });

  it('fails the tag when one byte of the ciphertext, the createdAt, the IV or the tag changed', async () => {
    const sealed = await seal(randomBytes(1000));
    for (const offset of [
      HYB_HEADER + 10,
      13 + 7,
      HYB_HEADER - 1,
      sealed.length - 1,
    ]) {
      const altered = Buffer.from(sealed);
      altered[offset] ^= 0x01;
      await expect(open(altered)).rejects.toThrow(/failed authentication/);
    }
  });

  it('refuses a changed wrapped key and another private key before any plaintext', async () => {
    const sealed = await seal(randomBytes(1000));
    const altered = Buffer.from(sealed);
    altered[23 + 5] ^= 0x01;
    await expect(open(altered)).rejects.toThrow();
    await expect(open(sealed, pemPair().privateKey)).rejects.toThrow();
  });

  it('refuses a GCM backup and a truncated hybrid one', async () => {
    await expect(open(await encrypt(randomBytes(100)))).rejects.toThrow(
      'not a YEKORA_HYB_V1 backup'
    );
    const sealed = await seal(randomBytes(1000));
    await expect(open(sealed.subarray(0, 50))).rejects.toThrow(
      'backup is truncated'
    );
  });
});

describe('hybrid files (FC 090 T2.1)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'yekora-hyb-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('seals a dump with the public key and opens it with the private one', async () => {
    const dump = gzipSync('CREATE TABLE media_blobs (sha256 CHAR(64));\n');
    const sealed = join(dir, 'yekora_20261205T130000.123Z.sql.gz.hyb');
    const opened = join(dir, 'backup.sql.gz');
    await encryptHybridToFile(
      Readable.from([dump]),
      sealed,
      KEYS.publicKey,
      CREATED_AT
    );
    expect(readHybHeader(readFileSync(sealed))?.createdAtMs).toBe(CREATED_AT);
    await decryptHybridToFile(sealed, opened, KEYS.privateKey);
    expect(readFileSync(opened).equals(dump)).toBe(true);
  });

  it('deletes the output when the createdAt of the file was changed', async () => {
    const sealed = join(dir, 'backup.sql.gz.hyb');
    const opened = join(dir, 'backup.sql.gz');
    await encryptHybridToFile(
      Readable.from([randomBytes(5000)]),
      sealed,
      KEYS.publicKey,
      CREATED_AT
    );
    const altered = readFileSync(sealed);
    altered[13 + 7] ^= 0x01;
    writeFileSync(sealed, altered);
    await expect(
      decryptHybridToFile(sealed, opened, KEYS.privateKey)
    ).rejects.toThrow(/failed authentication/);
    expect(existsSync(opened)).toBe(false);
  });
});
