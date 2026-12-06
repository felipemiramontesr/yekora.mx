import { serializeJsonLd, type JsonLdNode } from '@/lib/seo/jsonLd';

/**
 * Structured data for search engines (FC 091 F1): one `<script type="application/ld+json">` in the
 * static HTML. The serializer escapes `<`, `>` and `&`, so catalog text can never close the
 * script (OWASP A03).
 *
 * @param data - One schema.org node or a list of them.
 */
export function JsonLd({
  data,
}: Readonly<{ data: JsonLdNode | JsonLdNode[] }>) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
