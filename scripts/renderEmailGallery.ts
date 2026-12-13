/**
 * The local gallery of the mail (FC 100 F3, T2.5): the 25 kinds × `es-MX` and `en` = 50 messages,
 * rendered with made-up data by the code that renders the real ones, on one page for Ω to review.
 *
 * It only writes `tmp/email-gallery.html`, which git ignores and nothing publishes (never under
 * `public/`). It has no transport, no SMTP client and no way to send: each message is shown in a
 * sandboxed frame, next to its subject and its plain text.
 *
 * CLI: `bun scripts/renderEmailGallery.ts` — prints the path it wrote.
 *
 * @module
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { MailLocale } from '../apps/api/src/services/emailTemplate';
import type { MailMessage } from '../apps/api/src/services/mailRender';
import {
  MAIL_KINDS,
  MAIL_LOCALES,
  type MailKind,
  renderSample,
} from '../apps/api/src/services/mailSamples';

/** Where the gallery is written, relative to the repository: ignored by git, outside `public/`. */
export const GALLERY_PATH = join('tmp', 'email-gallery.html');

/** One rendered message of the gallery. */
export interface GalleryEntry {
  kind: MailKind;
  locale: MailLocale;
  message: MailMessage;
}

/** Text escaped for HTML content and for a double-quoted attribute. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** The anchor of one message in the page. */
function anchorOf(entry: GalleryEntry): string {
  return `${entry.kind}-${entry.locale}`;
}

/** One message: its kind and language, its subject, its HTML in a sandboxed frame, its text. */
function section(entry: GalleryEntry): string {
  const { message } = entry;
  return `<section id="${anchorOf(entry)}">
<h2>${entry.kind} · ${entry.locale}</h2>
<p><strong>Subject:</strong> ${escapeHtml(message.subject)}</p>
<iframe title="${escapeHtml(`${entry.kind} ${entry.locale}`)}" sandbox="" loading="lazy" srcdoc="${escapeHtml(message.html ?? '')}"></iframe>
<details><summary>Plain text</summary><pre>${escapeHtml(message.text)}</pre></details>
</section>`;
}

/**
 * The page of the gallery: an index and one section for each message.
 *
 * @param entries - The rendered messages, in the order they are shown.
 * @returns A complete HTML document.
 */
export function galleryPage(entries: readonly GalleryEntry[]): string {
  const index = entries
    .map(
      (entry) =>
        `<li><a href="#${anchorOf(entry)}">${entry.kind} · ${entry.locale}</a></li>`
    )
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>YĒKORA · mail gallery (${entries.length})</title>
<style>
body{font-family:system-ui,sans-serif;margin:2rem;background:#f4f1ea;color:#1f3a3d}
ol{columns:3;font-size:.9rem}
section{margin:2rem 0;padding:1rem;background:#fff;border-radius:8px}
iframe{width:100%;height:720px;border:1px solid #ccc;border-radius:4px}
pre{white-space:pre-wrap}
</style>
</head>
<body>
<h1>YĒKORA · mail gallery</h1>
<p>${entries.length} messages rendered locally with made-up data. Nothing was sent.</p>
<ol>
${index}
</ol>
${entries.map(section).join('\n')}
</body>
</html>
`;
}

/**
 * Renders every kind of mail in both languages.
 *
 * @returns The 50 messages, kind by kind, Spanish first.
 */
export async function renderGallery(): Promise<GalleryEntry[]> {
  const pairs = MAIL_KINDS.flatMap((kind) =>
    MAIL_LOCALES.map((locale) => ({ kind, locale }))
  );
  return Promise.all(
    pairs.map(async ({ kind, locale }) => ({
      kind,
      locale,
      message: (await renderSample(kind, locale)).message,
    }))
  );
}

/**
 * Writes the gallery under `root`.
 *
 * @param root - The repository's root.
 * @returns The path written.
 */
export async function writeGallery(root: string): Promise<string> {
  const path = join(root, GALLERY_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, galleryPage(await renderGallery()), 'utf8');
  return path;
}

if (import.meta.main) {
  console.log(`[OK] ${await writeGallery(process.cwd())}`);
}
