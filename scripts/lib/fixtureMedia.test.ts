import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogSnapshot } from '@/lib/catalog/snapshot';
import { isGeneratedMedia, publishFixtureMedia } from './fixtureMedia';

const PHOTO = Buffer.from('RIFF....WEBPVP8 a photo');
const DIGEST = createHash('sha256').update(PHOTO).digest('hex');

/** A snapshot whose products name these image paths. */
const snapshotWith = (...paths: string[]) =>
  ({
    products: {
      'es-MX': [{ images: paths.map((path) => ({ path, alt: 'Foto' })) }],
      en: [{ images: paths.map((path) => ({ path, alt: 'Photo' })) }],
    },
  }) as unknown as CatalogSnapshot;

let work: string;
let dirs: { from: string; to: string };

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'yekora-fixture-media-'));
  dirs = { from: join(work, 'kept'), to: join(work, 'site', 'v1', 'media') };
  mkdirSync(dirs.from);
  writeFileSync(join(dirs.from, `${DIGEST}.webp`), PHOTO);
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('the photos of the E2E catalog (FC 105 F3b)', () => {
  it('publishes each photo a fixture names once, by its digest, with the type of the folder', () => {
    const count = publishFixtureMedia(
      snapshotWith(`/v1/media/${DIGEST}`, 'https://elsewhere.example/x.png'),
      dirs
    );
    expect(count).toBe(1);
    expect(readFileSync(join(dirs.to, DIGEST))).toEqual(PHOTO);
    expect(readFileSync(join(dirs.to, '.htaccess'), 'utf8')).toBe(
      'ForceType image/webp\n'
    );
  });

  it('publishes the thumbnail and the zoom of a photo too (FC 117)', () => {
    const thumb = Buffer.from('RIFF....WEBPVP8 a thumbnail');
    const zoom = Buffer.from('RIFF....WEBPVP8 a zoom');
    const [thumbDigest, zoomDigest] = [thumb, zoom].map((bytes) => {
      const digest = createHash('sha256').update(bytes).digest('hex');
      writeFileSync(join(dirs.from, `${digest}.webp`), bytes);
      return digest;
    });
    const snapshot = {
      products: {
        'es-MX': [
          {
            images: [
              {
                path: `/v1/media/${DIGEST}`,
                thumbPath: `/v1/media/${thumbDigest}`,
                zoomPath: `/v1/media/${zoomDigest}`,
                alt: 'Foto',
              },
            ],
          },
        ],
        en: [],
      },
    } as unknown as CatalogSnapshot;
    expect(publishFixtureMedia(snapshot, dirs)).toBe(3);
    expect(readFileSync(join(dirs.to, zoomDigest))).toEqual(zoom);
  });

  it('refuses a photo that does not match its digest', () => {
    writeFileSync(join(dirs.from, `${DIGEST}.webp`), 'tampered');
    expect(() =>
      publishFixtureMedia(snapshotWith(`/v1/media/${DIGEST}`), dirs)
    ).toThrow('does not match its digest');
  });

  it('removes what an earlier build published when the build is not of the fixture, or names no photo', () => {
    publishFixtureMedia(snapshotWith(`/v1/media/${DIGEST}`), dirs);
    expect(publishFixtureMedia(null, dirs)).toBe(0);
    expect(existsSync(dirs.to)).toBe(false);
    publishFixtureMedia(snapshotWith(`/v1/media/${DIGEST}`), dirs);
    expect(publishFixtureMedia(snapshotWith(), dirs)).toBe(0);
    expect(existsSync(dirs.to)).toBe(false);
  });
});

describe('the fixture photos the dead-code gate leaves out (FC 105 Enmienda 4, D4)', () => {
  const root = join(tmpdir(), 'repo');
  const media = join(root, 'public', 'v1', 'media');

  it('leaves out only the files a build published in public/v1/media', () => {
    expect(isGeneratedMedia(root, join(media, DIGEST))).toBe(true);
    expect(isGeneratedMedia(root, join(media, '.htaccess'))).toBe(true);
  });

  it('audits the folder itself, a sibling and every other file of public/', () => {
    expect(isGeneratedMedia(root, media)).toBe(false);
    expect(
      isGeneratedMedia(root, join(root, 'public', 'v1', 'media2', DIGEST))
    ).toBe(false);
    expect(
      isGeneratedMedia(root, join(root, 'public', 'brand', 'logo.svg'))
    ).toBe(false);
    expect(
      isGeneratedMedia(root, join(root, 'public', 'v1', 'media.txt'))
    ).toBe(false);
  });
});
