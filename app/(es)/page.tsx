import { HomeView } from '@/components/views/HomeView';
import { loadSnapshot } from '@/lib/catalog/snapshot';
import { pageMetadata } from '@/lib/seo/routeMetadata';

export const metadata = pageMetadata('home', 'es-MX');

export default function Page() {
  return <HomeView locale="es-MX" snapshot={loadSnapshot()} />;
}
