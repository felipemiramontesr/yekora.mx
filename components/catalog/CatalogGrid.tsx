'use client';

import { FilterX, RotateCcw, SearchX } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Messages } from '@/app/i18n';
import { isDiscipline, type Locale } from '@/lib/i18n/localeSet';
import { fill } from '@/lib/catalog/format';
import { disciplinesOf, type GridItem } from '@/lib/catalog/gridItem';
import { matchEntries } from '@/lib/catalog/search';
import { ProductCard, useLiveItems } from './ProductCards';
import { collator, pluralRules } from '@/lib/i18n/intlCache';
import { Button } from '../ui/Button';

/** A filter built from the properties the products really carry (FC 048 T1.2). */
interface PropertyFilter {
  /** Code of the group of properties. */
  code: string;
  /** Its name, in the language of the page. */
  name: string;
  /** The values some product has, sorted by name. */
  values: { code: string; name: string }[];
}

/**
 * The filters of the properties: one per filterable group some product has, in the order the
 * products give them (the store's), each with only the values present. A group or a value added
 * in the console shows up with no change to the code (ADR 0007).
 */
function propertyFilters(items: readonly GridItem[], locale: Locale) {
  const groups = new Map<
    string,
    { name: string; values: Map<string, string> }
  >();
  for (const item of items) {
    for (const property of item.properties) {
      if (!property.isFilterable) continue;
      const group = groups.get(property.groupCode) ?? {
        name: property.groupName,
        values: new Map<string, string>(),
      };
      group.values.set(property.valueCode, property.valueName);
      groups.set(property.groupCode, group);
    }
  }
  return [...groups].map(([code, group]): PropertyFilter => ({
    code,
    name: group.name,
    values: [...group.values]
      .map(([valueCode, name]) => ({ code: valueCode, name }))
      .sort((a, b) => collator(locale).compare(a.name, b.name)),
  }));
}

/** Props of {@link CatalogGrid}. */
interface CatalogGridProps {
  /** Language of the page (name sorting and plural rules). */
  locale: Locale;
  /** Every product of the catalog. */
  items: GridItem[];
  /** `catalog` texts of the page's language. */
  messages: Messages['catalog'];
  /** The names of the disciplines in the page's language (for a discipline with no products yet). */
  disciplineNames: Messages['disciplines'];
}

type Sort = 'name' | 'price_asc' | 'price_desc' | 'rating_desc';

/** The thresholds of the rating filter (FC 125 T1.2), as `?estrellas=` and the select name them. */
const MIN_RATINGS = ['4', '3', '2', '1'] as const;

/** A threshold of the address, or `''` (any) for anything that is not one of them. */
const minRatingOf = (asked: string | null | undefined) =>
  MIN_RATINGS.find((threshold) => threshold === asked) ?? '';

/** Whether a card has published reviews (FC 125 T1.1, H). */
const isRated = (
  item: GridItem
): item is GridItem & { rating: { average: number; count: number } } =>
  item.rating !== undefined && item.rating.count > 0;

/**
 * Whether a card passes the rating filter (FC 125 T1.2): with no threshold, or with no rated
 * product in the catalog (the filter is hidden then), every card does; otherwise only a card with
 * reviews whose average reaches it.
 */
const meetsRating = (item: GridItem, minRating: string, hasRated: boolean) =>
  minRating === '' ||
  !hasRated ||
  (isRated(item) && item.rating.average >= Number(minRating));

/**
 * «Mejor calificados» (FC 125 T2.3), a total order: the rated cards first, then the higher
 * average, then the more reviews, then the name.
 */
function byRating(compare: (a: string, b: string) => number) {
  return (a: GridItem, b: GridItem) => {
    const ra = isRated(a) ? a.rating : null;
    const rb = isRated(b) ? b.rating : null;
    if (ra === null || rb === null) {
      if (ra !== rb) return ra === null ? 1 : -1;
      return compare(a.name, b.name);
    }
    return (
      rb.average - ra.average || rb.count - ra.count || compare(a.name, b.name)
    );
  };
}

/** Whether a product belongs to a discipline, the main one or any other (FC 114 T2.2). */
const belongsTo = (item: GridItem, slug: string) =>
  disciplinesOf(item).some((discipline) => discipline.slug === slug);

/**
 * What the search reads of a card: its name or, of a family, also that of each variant, so «bota
 * negra 26» finds it (FC 148).
 */
const searchable = (item: GridItem): GridItem[] => [
  item,
  ...(item.variants ?? []).map(({ name }) => ({ ...item, name })),
];

/** Every discipline some product belongs to, once, sorted by its localized name. */
function disciplinesIn(
  items: readonly GridItem[],
  locale: Locale
): { slug: string; name: string }[] {
  const names = new Map(
    items.flatMap(disciplinesOf).map(({ slug, name }) => [slug, name])
  );
  return [...names]
    .map(([slug, name]) => ({ slug, name }))
    .sort((a, b) => collator(locale).compare(a.name, b.name));
}

function comparator(sort: Sort, locale: Locale) {
  if (sort === 'price_asc') {
    return (a: GridItem, b: GridItem) => a.priceMxnCents - b.priceMxnCents;
  }
  if (sort === 'price_desc') {
    return (a: GridItem, b: GridItem) => b.priceMxnCents - a.priceMxnCents;
  }
  const { compare } = collator(locale);
  if (sort === 'rating_desc') return byRating(compare);
  return (a: GridItem, b: GridItem) => compare(a.name, b.name);
}

// A labelled select. The label points at the select (htmlFor) instead of wrapping it, so the
// accessible name is exactly the label, not the label plus the selected option.
function Filter({
  label,
  value,
  onChange,
  disabled,
  children,
}: Readonly<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  children: ReactNode;
}>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1 text-sm font-semibold">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 rounded-md border border-petroleo/30 bg-white px-3 font-normal text-petroleo"
      >
        {children}
      </select>
    </div>
  );
}

/**
 * Reads the filters the address carries (FC 047 T2.1, T1.2): `?disciplina=` from the strip of
 * disciplines, `?q=` from the search of the header and `?estrellas=` (FC 125 T2.2, 1 to 4). It renders nothing, so while the page is
 * still the static HTML the full catalog is what shows; once the address is known it hands the
 * filters up, and again whenever the address changes (the strip links are client navigations).
 */
function UrlFilters({
  onChange,
}: Readonly<{
  onChange: (filters: {
    discipline: string;
    query: string;
    minRating: string;
  }) => void;
}>) {
  const params = useSearchParams();
  // A slug that is not one of the disciplines is ignored: the whole catalog shows (FC 052 T1.2).
  const asked = params?.get('disciplina') ?? '';
  const discipline = isDiscipline(asked) ? asked : '';
  const query = params?.get('q') ?? '';
  const minRating = minRatingOf(params?.get('estrellas'));
  const seen = useRef(false);
  useEffect(() => {
    // This renders after hydration, maybe after the person has already chosen something: an
    // address with no filter says nothing about it, so only a filter, or the end of one, counts.
    const first = !seen.current;
    seen.current = true;
    if (first && discipline === '' && query === '' && minRating === '') return;
    onChange({ discipline, query, minRating });
  }, [discipline, query, minRating, onChange]);
  return null;
}

/**
 * The catalog grid with its filters (discipline, properties and, once some product has reviews,
 * the rating of FC 125) and sort. Filtering runs in the browser
 * over the prerendered catalog, so the static export needs no page per filter; without
 * JavaScript the full catalog still shows. Filter options come from the products themselves,
 * so a discipline added in the database (ADR 0007) appears without a code change.
 *
 * FC 035 (256_AN): the selects stay disabled until React has hydrated them. A choice made on the
 * static HTML before that would be reset to the initial state and lost, so it cannot be made.
 */
export function CatalogGrid({
  locale,
  items: built,
  messages,
  disciplineNames,
}: Readonly<CatalogGridProps>) {
  const items = useLiveItems(built);
  const [discipline, setDiscipline] = useState('');
  const [query, setQuery] = useState('');
  // The value chosen in each property filter, by group code; empty or absent is «any».
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<Sort>('name');
  // FC 125 T1.2: the least average a card needs; empty is «any».
  const [minRating, setMinRating] = useState('');
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);
  const { filters } = messages;

  const disciplineOptions = useMemo(() => {
    const options = disciplinesIn(items, locale);
    // A discipline the address asks for, with no products yet, stays in the list so the select
    // shows what is filtered (FC 052 T1.2).
    return isDiscipline(discipline) &&
      !options.some((option) => option.slug === discipline)
      ? [...options, { slug: discipline, name: disciplineNames[discipline] }]
      : options;
  }, [items, locale, discipline, disciplineNames]);
  /** The discipline asked for when the catalog holds no product of it (FC 052 T1.2). */
  const noneOf =
    isDiscipline(discipline) &&
    !items.some((item) => belongsTo(item, discipline))
      ? discipline
      : null;
  // FC 125 T2.2: with no reviewed product the rating filter and sort are not offered at all.
  const hasRated = useMemo(() => items.some(isRated), [items]);
  const propertyFilterList = useMemo(
    () => propertyFilters(items, locale),
    [items, locale]
  );
  // The slugs that answer the search of the header, or null when there is none.
  const found = useMemo(
    () =>
      query.trim() === ''
        ? null
        : new Set(
            matchEntries(items.flatMap(searchable), query).map(
              (entry) => entry.slug
            )
          ),
    [items, query]
  );
  const visible = useMemo(
    () =>
      items
        .filter(
          (item) =>
            (discipline === '' || belongsTo(item, discipline)) &&
            Object.entries(chosen).every(
              ([group, value]) =>
                value === '' ||
                item.properties.some(
                  (property) =>
                    property.groupCode === group && property.valueCode === value
                )
            ) &&
            (found === null || found.has(item.slug)) &&
            meetsRating(item, minRating, hasRated)
        )
        .sort(comparator(sort, locale)),
    [items, discipline, chosen, found, sort, locale, minRating, hasRated]
  );
  const plural = pluralRules(locale).select(visible.length);

  // Stable, so the address is read again only when it changes, never after a choice of the person.
  const setFilters = useCallback(
    (next: { discipline: string; query: string; minRating: string }) => {
      setDiscipline(next.discipline);
      setQuery(next.query);
      setMinRating(next.minRating);
    },
    []
  );

  return (
    <>
      <Suspense fallback={null}>
        <UrlFilters onChange={setFilters} />
      </Suspense>
      <fieldset className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="sr-only">{filters.label}</legend>
        <Filter
          label={filters.discipline}
          value={discipline}
          onChange={setDiscipline}
          disabled={!isMounted}
        >
          <option value="">{filters.allDisciplines}</option>
          {disciplineOptions.map((option) => (
            <option key={option.slug} value={option.slug}>
              {option.name}
            </option>
          ))}
        </Filter>
        {propertyFilterList.map((filter) => (
          <Filter
            key={filter.code}
            label={filter.name}
            value={chosen[filter.code] ?? ''}
            onChange={(value) =>
              setChosen((current) => ({ ...current, [filter.code]: value }))
            }
            disabled={!isMounted}
          >
            <option value="">{filters.any}</option>
            {filter.values.map((value) => (
              <option key={value.code} value={value.code}>
                {value.name}
              </option>
            ))}
          </Filter>
        ))}
        {hasRated && (
          <Filter
            label={filters.rating}
            value={minRating}
            onChange={setMinRating}
            disabled={!isMounted}
          >
            <option value="">{filters.any}</option>
            {MIN_RATINGS.map((threshold) => (
              <option key={threshold} value={threshold}>
                {fill(filters.ratingAtLeast, { n: threshold })}
              </option>
            ))}
          </Filter>
        )}
        <Filter
          label={filters.sort}
          value={sort}
          onChange={(value) => setSort(value as Sort)}
          disabled={!isMounted}
        >
          <option value="name">{filters.sortName}</option>
          <option value="price_asc">{filters.sortPriceAsc}</option>
          <option value="price_desc">{filters.sortPriceDesc}</option>
          {hasRated && (
            <option value="rating_desc">{filters.sortRating}</option>
          )}
        </Filter>
      </fieldset>

      {/* <output> carries the status role natively, so the count is announced when it changes. */}
      <output className="mt-6 block text-sm text-petroleo/80">
        {query.trim() !== '' &&
          `${fill(filters.searching, { query: query.trim() })} · `}
        {fill(plural === 'one' ? filters.results.one : filters.results.other, {
          count: visible.length,
        })}
      </output>
      {query.trim() !== '' && (
        <Button
          icon={FilterX}
          type="button"
          onClick={() => {
            // Drops `?q=` from the address too, so a reload does not bring the search back.
            globalThis.history.replaceState(
              null,
              '',
              globalThis.location.pathname
            );
            setQuery('');
          }}
          variant="link"
          className="mt-2"
        >
          {filters.clearSearch}
        </Button>
      )}

      {visible.length === 0 ? (
        <div className="mt-6 flex flex-col items-start gap-4">
          <p className="flex items-center gap-2">
            <SearchX aria-hidden="true" focusable="false" size={18} />
            {noneOf
              ? fill(filters.emptyDiscipline, {
                  discipline: disciplineNames[noneOf],
                })
              : filters.empty}
          </p>
          <Button
            icon={RotateCcw}
            type="button"
            onClick={() => {
              setDiscipline('');
              setChosen({});
              setQuery('');
              setMinRating('');
            }}
            variant="secondary"
          >
            {noneOf ? filters.seeAll : filters.reset}
          </Button>
        </div>
      ) : (
        <ul className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((item) => (
            <li key={item.slug}>
              <ProductCard item={item} locale={locale} messages={messages} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
