import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Db } from './db';
import { inspectMedia, matchesDigest, readMedia, storeMedia } from './media';
import { SHA256_HEX } from '../../../../lib/catalog/adminTypes';

const bytes = Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ', 'latin1');
const digest = createHash('sha256').update(bytes).digest('hex');

/** Db port that answers one statement and records what it received. */
function oneAnswer(rows: unknown[]) {
  const calls: { sql: string; params: readonly unknown[] }[] = [];
  const db: Db = {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      calls.push({ sql, params });
      return rows as Row[];
    },
    ping: async () => undefined,
    close: async () => undefined,
  };
  return { db, calls };
}

describe('readMedia (FC 029 F1)', () => {
  it('reads one blob by its digest, bound as a parameter', async () => {
    const { db, calls } = oneAnswer([
      { mime_type: 'image/webp', media_data: bytes },
    ]);
    await expect(readMedia(db, digest)).resolves.toEqual({
      mimeType: 'image/webp',
      data: bytes,
    });
    expect(calls).toEqual([
      {
        sql: 'SELECT mime_type, media_data FROM media_blobs WHERE sha256 = ?',
        params: [digest],
      },
    ]);
  });

  it('answers null when no blob has that digest', async () => {
    await expect(readMedia(oneAnswer([]).db, digest)).resolves.toBeNull();
  });
});

describe('matchesDigest (T2.2c)', () => {
  it('accepts bytes that hash to the digest and refuses any other', () => {
    expect(matchesDigest(bytes, digest)).toBe(true);
    expect(matchesDigest(Buffer.from('other'), digest)).toBe(false);
  });
});

describe('SHA256_HEX', () => {
  it('admits only 64 lowercase hex characters', () => {
    expect(SHA256_HEX.test(digest)).toBe(true);
    expect(SHA256_HEX.test(digest.toUpperCase())).toBe(false);
    expect(SHA256_HEX.test(digest.slice(1))).toBe(false);
    expect(SHA256_HEX.test(`${digest}0`)).toBe(false);
  });
});

/** A PNG of the given size; `padding` grows the file without changing the header. */
function png(width: number, height: number, padding = 0): Buffer {
  const bytes = Buffer.alloc(33 + padding);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

describe('inspectMedia (FC 117 T1.1: MediaUploadAccepted ⟺ M ∧ S ∧ D)', () => {
  it('accepts a square PNG, declared as PNG, and names its digest', () => {
    const image = png(800, 800);
    expect(inspectMedia(image, 'image/png')).toEqual({
      code: 'MEDIA_ACCEPTED',
      sha256: createHash('sha256').update(image).digest('hex'),
      mimeType: 'image/png',
      width: 800,
      height: 800,
      sizeBytes: image.length,
    });
  });

  // The eight rows of T1.1: only M ∧ S ∧ D is accepted, and the first false input names the code.
  const BIG = 2_097_152;
  it.each([
    [true, true, true, png(800, 800), 'image/png', 'MEDIA_ACCEPTED'],
    [true, true, false, png(800, 600), 'image/png', 'MEDIA_DIMENSIONS_INVALID'],
    [
      true,
      false,
      true,
      png(1200, 1200, BIG),
      'image/png',
      'MEDIA_SIZE_EXCEEDED',
    ],
    [
      true,
      false,
      false,
      png(1000, 1200, BIG),
      'image/png',
      'MEDIA_SIZE_EXCEEDED',
    ],
    [false, true, true, png(800, 800), 'image/webp', 'MEDIA_UNSAFE_TYPE'],
    [false, true, false, png(800, 600), 'image/webp', 'MEDIA_UNSAFE_TYPE'],
    [
      false,
      false,
      true,
      png(1200, 1200, BIG),
      'image/webp',
      'MEDIA_UNSAFE_TYPE',
    ],
    [
      false,
      false,
      false,
      png(1000, 1200, BIG),
      'image/webp',
      'MEDIA_UNSAFE_TYPE',
    ],
  ])('M=%s S=%s D=%s → %s', (_m, _s, _d, bytes, declared, code) => {
    expect(inspectMedia(bytes, declared as string).code).toBe(code);
  });

  it('refuses SVG and an unknown signature, whatever is declared', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(inspectMedia(svg, 'image/svg+xml').code).toBe('MEDIA_UNSAFE_TYPE');
    expect(inspectMedia(svg, 'image/png').code).toBe('MEDIA_UNSAFE_TYPE');
    const huge = Buffer.alloc(BIG + 1, 0x20);
    expect(inspectMedia(huge, 'image/png').code).toBe('MEDIA_UNSAFE_TYPE');
  });

  it('takes exactly 2 MB and refuses one byte more (S)', () => {
    expect(inspectMedia(png(1200, 1200, BIG - 33), 'image/png').code).toBe(
      'MEDIA_ACCEPTED'
    );
    expect(inspectMedia(png(1200, 1200, BIG - 32), 'image/png').code).toBe(
      'MEDIA_SIZE_EXCEEDED'
    );
  });

  it.each([300, 2000])('accepts a square of %i px, an edge of D', (side) => {
    expect(inspectMedia(png(side, side), 'image/png').code).toBe(
      'MEDIA_ACCEPTED'
    );
  });

  it.each([
    [299, 299],
    [2001, 2001],
    [0, 0],
    [600, 400],
    [1200, 1199],
  ])(
    'refuses %i × %i px: only squares of 300 to 2000 px (D = ⊥)',
    (width, height) => {
      expect(inspectMedia(png(width, height), 'image/png').code).toBe(
        'MEDIA_DIMENSIONS_INVALID'
      );
    }
  );
});

describe('storeMedia (T2.2a: one row per digest)', () => {
  const image = png(300, 300);
  const verdict = inspectMedia(image, 'image/png') as Extract<
    ReturnType<typeof inspectMedia>,
    { code: 'MEDIA_ACCEPTED' }
  >;

  it('inserts a new digest with its type, size and bytes', async () => {
    const { db, calls } = oneAnswer([]);
    await expect(storeMedia(db, image, verdict)).resolves.toBe(true);
    expect(calls[0].sql).toContain('FOR UPDATE');
    expect(calls[1].params).toEqual([
      verdict.sha256,
      'image/png',
      300,
      300,
      image.length,
      image,
    ]);
  });

  it('leaves an existing digest as it is', async () => {
    const { db, calls } = oneAnswer([{ sha256: verdict.sha256 }]);
    await expect(storeMedia(db, image, verdict)).resolves.toBe(false);
    expect(calls).toHaveLength(1);
  });
});
