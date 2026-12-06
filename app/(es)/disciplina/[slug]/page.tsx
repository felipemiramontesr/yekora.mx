import { disciplineRoute } from '@/components/catalog/disciplineRoute';

const route = disciplineRoute('es-MX');

// Only the disciplines of the build exist: the export is static.
export const dynamicParams = false;
export const generateStaticParams = route.generateStaticParams;
export const generateMetadata = route.generateMetadata;
export default route.Page;
