import type { ReactNode } from 'react';
import { getMessages } from '@/app/i18n';
import { MaintenanceBanner } from '@/components/maintenance/MaintenanceBanner';
import { PwaRegister } from '@/components/PwaRegister';
import { SiteShell } from '@/components/views/SiteShell';
import { siteMetadata } from '@/lib/seo/routeMetadata';

export const metadata = siteMetadata('en');

export default function Layout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <SiteShell locale="en">
      <MaintenanceBanner locale="en" texts={getMessages('en').maintenance} />
      <PwaRegister />
      {children}
    </SiteShell>
  );
}
