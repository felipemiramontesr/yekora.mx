import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAIL_KINDS } from '../apps/api/src/services/mailSamples';
import {
  GALLERY_PATH,
  galleryPage,
  renderGallery,
  writeGallery,
} from './renderEmailGallery';

/** Directories a test wrote into, removed after it. */
const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true });
});

describe('renderEmailGallery (FC 100 F3, T2.5)', () => {
  it('renders the 25 kinds in es-MX and en: 50 messages, each once, Spanish first', async () => {
    const entries = await renderGallery();
    expect(entries).toHaveLength(50);
    expect(new Set(entries.map((e) => `${e.kind}-${e.locale}`)).size).toBe(50);
    expect(entries.slice(0, 2).map((e) => [e.kind, e.locale])).toEqual([
      [MAIL_KINDS[0], 'es-MX'],
      [MAIL_KINDS[0], 'en'],
    ]);
    for (const { message } of entries) {
      expect(message.html).toContain('alt="YĒKORA"');
    }
  });

  it('shows each message in a sandboxed frame, its subject and its text escaped', () => {
    const page = galleryPage([
      {
        kind: 'SIGN_IN_CODE',
        locale: 'en',
        message: {
          to: 'ana@example.test',
          subject: 'A <b>"code"</b>',
          text: 'Use <this> & that',
        },
      },
    ]);
    expect(page).toContain('<title>YĒKORA · mail gallery (1)</title>');
    expect(page).toContain('<a href="#SIGN_IN_CODE-en">SIGN_IN_CODE · en</a>');
    expect(page).toContain('A &lt;b&gt;&quot;code&quot;&lt;/b&gt;');
    expect(page).toContain('Use &lt;this&gt; &amp; that');
    // A message without HTML still gets its (empty) frame, which runs nothing.
    expect(page).toContain('sandbox="" loading="lazy" srcdoc=""');
    expect(page).not.toContain('<script');
  });

  it('writes only tmp/email-gallery.html, which git ignores and is never under public/', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gallery-'));
    made.push(root);
    const path = await writeGallery(root);
    expect(path).toBe(join(root, GALLERY_PATH));
    expect(GALLERY_PATH).not.toMatch(/public/);
    const page = readFileSync(path, 'utf8');
    expect(page.match(/<section /g)).toHaveLength(50);
    expect(page).toContain('Nothing was sent.');
    expect(readFileSync('.gitignore', 'utf8')).toMatch(/^\/tmp\/$/m);
  });

  it('has no transport: neither the script nor its samples can send', () => {
    for (const file of [
      'scripts/renderEmailGallery.ts',
      'apps/api/src/services/mailSamples.ts',
    ]) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/nodemailer|outboxDispatcher|smtpSender/);
    }
  });
});
