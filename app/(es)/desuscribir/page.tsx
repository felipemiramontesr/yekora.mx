import { getMessages } from '@/app/i18n';
import { UnsubscribeView } from '@/components/privacy/UnsubscribeView';
import { pageMetadata } from '@/lib/seo/routeMetadata';

// The unsubscribe link carries a personal token: never indexed, never followed (FC 088, A05).
export const metadata = {
  ...pageMetadata('unsubscribe', 'es-MX'),
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <UnsubscribeView texts={getMessages('es-MX').unsubscribe} locale="es-MX" />
  );
}
