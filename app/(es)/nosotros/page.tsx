import { AboutView } from '@/components/views/AboutView';
import { pageMetadata } from '@/lib/seo/routeMetadata';

export const metadata = pageMetadata('about', 'es-MX');

export default function Page() {
  return <AboutView locale="es-MX" />;
}
