import type { ReactNode } from 'react';
import type { Messages } from '@/app/i18n';

/** Keys of `legal` that hold a full document (title + sections). */
type LegalDocumentKey = 'privacy' | 'cookies' | 'terms' | 'shipping';

/** A section of a legal document; one with an `anchor` can be linked to (`#politica-de-resenas`). */
interface LegalSection {
  title: string;
  paragraphs: readonly string[];
  anchor?: string;
}

/** Props of {@link LegalDocument}. */
interface LegalDocumentProps {
  /** The localized `legal` dictionary; supplies the "last updated" label and date. */
  legal: Messages['legal'];
  /** The document to render: privacy notice, cookie policy, terms or shipping and returns. */
  document: Messages['legal'][LegalDocumentKey];
  /** «Where you are», above the title (FC 078). */
  trail?: ReactNode;
  /** Extra content after the sections, e.g. the cookie table. */
  children?: ReactNode;
}

/**
 * Shared layout of every legal page: title, last-updated date and the document's sections.
 *
 * Invariant (FC 005, I-AntiPending): the published texts are final. There is no draft notice
 * and no placeholder; anything still pending lives in the local backlog (K), never on the site.
 */
export function LegalDocument({
  legal,
  document,
  trail,
  children,
}: Readonly<LegalDocumentProps>) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-16">
      {trail}
      <h1 className="mt-4 text-4xl font-semibold">{document.title}</h1>
      <p className="mt-3 text-sm text-petroleo/80">
        {legal.updatedLabel}: {legal.updated}
      </p>
      {(document.sections as readonly LegalSection[]).map((section) => (
        <section key={section.title} id={section.anchor} className="mt-10">
          <h2 className="text-2xl font-semibold">{section.title}</h2>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph} className="mt-3 leading-relaxed">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
      {children}
    </article>
  );
}
