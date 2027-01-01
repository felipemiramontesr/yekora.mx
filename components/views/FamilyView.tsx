import { getMessages, type Locale } from '@/app/i18n';
import type { ExchangeRate, Product } from '@/lib/api/catalogClient';
import { priceNote } from '@/lib/catalog/format';
import { builtAvailability, shownPriceOf } from '@/lib/catalog/livePrice';
import type { FamilyPage } from '@/lib/catalog/snapshot';
import { productGroupLd } from '@/lib/seo/jsonLd';
import { FamilyPanel, type PanelVariant } from '../catalog/FamilyPanel';
import { ProductFacts, ProductFrame } from './ProductView';

/** Props of {@link FamilyView}. */
interface FamilyViewProps {
  /** Language of the page. */
  locale: Locale;
  /** The family and its variants, in that language. */
  page: FamilyPage;
  /** FIX of the USD reference, or null. */
  exchangeRate: ExchangeRate | null;
}

/**
 * The galleries of a family, each once, and which one is of each variant: those of one color share
 * their photos, which the page then carries a single time.
 */
function galleriesOf(variants: readonly Product[]): {
  galleries: Product['images'][];
  indexOf: (variant: Product) => number;
} {
  const keyOf = ({ images }: Product) =>
    images.map(({ path }) => path).join(' ');
  const byKey = new Map(
    variants.map((variant) => [keyOf(variant), variant.images])
  );
  const keys = [...byKey.keys()];
  return {
    galleries: [...byKey.values()],
    indexOf: (variant) => keys.indexOf(keyOf(variant)),
  };
}

/**
 * Page body of a family of products (FC 148), shared by `/catalogo/<slug>/` and
 * `/en/catalog/<slug>/`: what its variants share is drawn here, on the server; the photos, the
 * choice of size or color and the purchase, in {@link FamilyPanel}.
 */
export function FamilyView({
  locale,
  page: { family, variants },
  exchangeRate,
}: Readonly<FamilyViewProps>) {
  const { catalog } = getMessages(locale);
  const [first] = variants;
  const axes = new Set(family.axes.map(({ groupCode }) => groupCode));
  const { galleries, indexOf } = galleriesOf(variants);
  return (
    <ProductFrame
      locale={locale}
      product={{
        slug: family.slug,
        name: family.name,
        discipline: first.discipline,
        disciplineName: first.disciplineName,
      }}
      jsonLd={productGroupLd(family, variants, locale)}
      // Every variant carries the reviews of the whole family.
      summary={first.reviewSummary}
      variants={variants.map(({ slug }) => slug)}
    >
      <FamilyPanel
        family={{ slug: family.slug, name: family.name, axes: family.axes }}
        variants={variants.map((variant): PanelVariant => ({
          slug: variant.slug,
          sku: variant.sku,
          variantValues: variant.variantValues ?? [],
          shown: shownPriceOf(variant),
          availability: builtAvailability(variant),
          gallery: indexOf(variant),
        }))}
        galleries={galleries}
        discipline={first.discipline}
        allowsReturn={first.allowsReturn}
        note={priceNote(catalog.price, exchangeRate, locale)}
        locale={locale}
        messages={catalog}
        facts={
          // What tells the variants apart is in the choice, not among the facts (D4).
          <ProductFacts
            product={{
              ...first,
              properties: first.properties.filter(
                ({ groupCode }) => !axes.has(groupCode)
              ),
            }}
            texts={catalog.product}
          />
        }
      >
        <p className="mt-6 whitespace-pre-line leading-relaxed">
          {family.description}
        </p>
      </FamilyPanel>
    </ProductFrame>
  );
}
