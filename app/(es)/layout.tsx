import type { ReactNode } from 'react';
import { getMessages } from '@/app/i18n';
import { MaintenanceBanner } from '@/components/maintenance/MaintenanceBanner';
import { PwaRegister } from '@/components/PwaRegister';
import { SiteShell } from '@/components/views/SiteShell';
import { siteMetadata } from '@/lib/seo/routeMetadata';

export const metadata = siteMetadata('es-MX');

export default function Layout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <SiteShell locale="es-MX">
      <MaintenanceBanner
        locale="es-MX"
        texts={getMessages('es-MX').maintenance}
      />
      <PwaRegister />
      {children}
    </SiteShell>
  );
}
