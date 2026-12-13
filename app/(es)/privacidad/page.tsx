import { LegalView } from '@/components/views/LegalView';
import { pageMetadata } from '@/lib/seo/routeMetadata';

export const metadata = pageMetadata('privacy', 'es-MX');

export default function Page() {
  return <LegalView locale="es-MX" document="privacy" />;
}
