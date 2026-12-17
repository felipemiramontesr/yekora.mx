'use client';

/**
 * «Clientes (CRM)» of `/cuenta/clientes/` (FC 087 F2, T2.7): the customer directory by cursor,
 * searched on the server by any word or figure a row shows (FC 105 F2, F3b) and filtered by a tag,
 * by consent and by ranges of paid orders and LTV (T1.5); the 360° card of one
 * customer; and the tags. Writing a note and giving, taking off, creating or retiring a tag are
 * offered only with `crm:write`, as a convenience: the API decides.
 *
 * @module
 */
import { Eye, Filter, FilterX } from 'lucide-react';
import { type SubmitEvent, useEffect, useId, useState } from 'react';
import {
  type CrmCustomer,
  type CrmMetricRanges,
  type CrmTag,
  judgeCrmRanges,
} from '@/lib/account/crmTypes';
import {
  type CrmFailure,
  listCrmTags,
  listCustomers,
} from '@/lib/api/crmClient';
import { formatMoney } from '@/lib/catalog/format';
import { CursorPager, useCursorStack } from '../ui/CursorPager';
import { ConsoleTabs, ListState, useListPage } from './consoleParts';
import { DataTable, useServerSearch } from '../ui/DataTable';
import { CrmCustomerCard } from './crm/CrmCustomerCard';
import { type CrmWords, failureText } from './crm/crmShared';
import { CrmTagPicker } from './crm/CrmTagPicker';
import { TextField } from '../ui/TextField';
import { CrmTagsTab } from './crm/CrmTagsTab';
import { Button } from '../ui/Button';

/** The most tags a picker offers: one page of the active ones, by name. */
const PICKER_TAGS = 100;

/** The consent filter: everybody, only who accepts campaign mail, or only who does not. */
const OPT_IN = ['all', 'yes', 'no'] as const;

/** The ends of the ranges as typed: paid orders, and LTV in pesos (FC 105 F3b). */
type RangeEnd = 'minOrders' | 'maxOrders' | 'minLtv' | 'maxLtv';

/** The filters of the directory as typed; the words searched go apart, as the person types them. */
interface Draft extends Record<RangeEnd, string> {
  tagSlug: string;
  optIn: (typeof OPT_IN)[number];
}

/** The filters applied: the tag, the consent and the ranges the gate let through (T1.5). */
interface Filters {
  tagSlug: string;
  optIn: (typeof OPT_IN)[number];
  ranges: CrmMetricRanges;
}

/** Nothing typed. */
const NO_DRAFT: Draft = {
  tagSlug: '',
  optIn: 'all',
  minOrders: '',
  maxOrders: '',
  minLtv: '',
  maxLtv: '',
};

/** No filter at all. */
const NO_FILTERS: Filters = { tagSlug: '', optIn: 'all', ranges: {} };

/** A count of orders as typed: nothing, a whole number, or NaN for the gate to refuse. */
const ordersOf = (text: string) => {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  return /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : Number.NaN;
};

/** Pesos as typed (`1500`, `$1,500.50`) in cents: nothing, the cents, or NaN for the gate to refuse. */
const centsOf = (text: string) => {
  const trimmed = text
    .trim()
    .replace(/^\$\s*/, '')
    .replaceAll(',', '');
  if (trimmed === '') return undefined;
  return /^\d{1,9}(\.\d{1,2})?$/.test(trimmed)
    ? Math.round(Number(trimmed) * 100)
    : Number.NaN;
};

/**
 * The ranges of a draft, judged as the API will judge them (T1.5).
 *
 * @param draft - What was typed.
 * @returns The ranges, or which of them is refused.
 */
function rangesOf(
  draft: Draft
):
  | { ok: true; ranges: CrmMetricRanges }
  | { ok: false; refused: 'orders' | 'ltv' } {
  const ranges: CrmMetricRanges = {
    minOrders: ordersOf(draft.minOrders),
    maxOrders: ordersOf(draft.maxOrders),
    minLtvMxnCents: centsOf(draft.minLtv),
    maxLtvMxnCents: centsOf(draft.maxLtv),
  };
  const verdict = judgeCrmRanges(ranges);
  if (verdict === 'APPLY_CRM_METRIC_RANGES') return { ok: true, ranges };
  return {
    ok: false,
    refused: verdict === 'REFUSE_INVALID_ORDER_RANGE' ? 'orders' : 'ltv',
  };
}

/** The active tags, read again whenever `round` changes. */
function useActiveTags(round: number): CrmTag[] {
  const [tags, setTags] = useState<CrmTag[]>([]);
  useEffect(() => {
    let current = true;
    void listCrmTags({ activeOnly: true, limit: PICKER_TAGS }).then(
      (result) => {
        if (current && result.ok) setTags(result.data.items);
      }
    );
    return () => {
      current = false;
    };
  }, [round]);
  return tags;
}

/** The filters of the directory: a tag, the consent and the ranges of orders and LTV. */
function FilterForm({
  words,
  tags,
  onApply,
}: Readonly<{
  words: CrmWords;
  tags: readonly CrmTag[];
  onApply: (filters: Filters) => void;
}>) {
  const { filters: texts } = words.texts;
  const base = useId();
  const [draft, setDraft] = useState<Draft>(NO_DRAFT);
  const [refused, setRefused] = useState<'orders' | 'ltv' | null>(null);
  const set = (next: Partial<Draft>) => setDraft({ ...draft, ...next });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const judged = rangesOf(draft);
    if (!judged.ok) {
      setRefused(judged.refused);
      return;
    }
    setRefused(null);
    onApply({
      tagSlug: draft.tagSlug,
      optIn: draft.optIn,
      ranges: judged.ranges,
    });
  }

  /** One end of a range: its name, how to fill it in and its example. */
  const end = (key: RangeEnd, group: 'orders' | 'ltv') => {
    const why = group === 'orders' ? texts.ordersInvalid : texts.ltvInvalid;
    return (
      <TextField
        key={key}
        id={`${base}-${key}`}
        label={key.startsWith('min') ? texts.min : texts.max}
        description={group === 'orders' ? texts.ordersHint : texts.ltvHint}
        example={group === 'orders' ? texts.ordersExample : texts.ltvExample}
        exampleLabel={words.exampleLabel}
        error={refused === group ? why : undefined}
        input={{
          inputMode: group === 'orders' ? 'numeric' : 'decimal',
          autoComplete: 'off',
          value: draft[key],
          onChange: (event) => set({ [key]: event.target.value }),
        }}
      />
    );
  };

  return (
    <form
      noValidate
      role="search"
      onSubmit={submit}
      className="flex flex-col gap-4 lg:flex-row lg:flex-wrap lg:items-end"
    >
      <CrmTagPicker
        label={texts.tagLabel}
        none={texts.allTags}
        tags={tags}
        value={draft.tagSlug}
        valueOf={(tag) => tag.slug}
        onChange={(tagSlug) => set({ tagSlug })}
      />
      <fieldset className="flex flex-col gap-1">
        <legend>{texts.optInLabel}</legend>
        <div className="flex flex-wrap gap-4">
          {OPT_IN.map((value) => (
            <label key={value} className="flex items-center gap-2">
              <input
                type="radio"
                name={`${base}-opt-in`}
                checked={draft.optIn === value}
                onChange={() => set({ optIn: value })}
                className="size-6"
              />
              {
                {
                  all: texts.optInAll,
                  yes: texts.optInYes,
                  no: texts.optInNo,
                }[value]
              }
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend>{texts.ordersLegend}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {end('minOrders', 'orders')}
          {end('maxOrders', 'orders')}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend>{texts.ltvLegend}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {end('minLtv', 'ltv')}
          {end('maxLtv', 'ltv')}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <Button
          icon={Filter}
          type="submit"
          variant="primary"
          className="self-start"
        >
          {texts.apply}
        </Button>
        <Button
          icon={FilterX}
          type="button"
          onClick={() => {
            setDraft(NO_DRAFT);
            setRefused(null);
            onApply(NO_FILTERS);
          }}
          variant="link"
          className="self-start"
        >
          {texts.clear}
        </Button>
      </div>
    </form>
  );
}

/** What the directory asks the API for the filters applied and the words searched. */
const queryOf = (
  filters: Filters,
  q: string,
  lang: string,
  cursor: string | undefined
) => ({
  q: q || undefined,
  lang,
  tagSlug: filters.tagSlug || undefined,
  marketingOptIn: filters.optIn === 'all' ? undefined : filters.optIn === 'yes',
  ...filters.ranges,
  cursor,
});

/** «Directorio de clientes»: newest account first, by cursor. */
function CustomersTab({
  words,
  tags,
  onOpen,
}: Readonly<{
  words: CrmWords;
  tags: readonly CrmTag[];
  onOpen: (id: string) => void;
}>) {
  const { texts, locale } = words;
  const { table } = texts;
  const stack = useCursorStack();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const { search, query } = useServerSearch(table.search, stack.reset);
  const list = useListPage<CrmCustomer, CrmFailure>(
    (cursor) => listCustomers(queryOf(filters, query, locale, cursor)),
    stack,
    {
      describe: (reason) => failureText(texts, reason),
      invalidCursor: texts.errors.unknown,
    },
    JSON.stringify([filters, query])
  );
  const money = (cents: number) => formatMoney(cents, 'MXN', locale);

  return (
    <section className="flex flex-col gap-4">
      <FilterForm
        words={words}
        tags={tags}
        onApply={(next) => {
          stack.reset();
          setFilters(next);
        }}
      />
      <ListState loading={table.loading} error={list.error} page={list.page} />
      {list.page && (
        <DataTable
          stackBelow="lg"
          caption={table.caption}
          search={search}
          busy={list.busy}
          empty={<p>{table.empty}</p>}
          columns={[
            table.customer,
            table.segment,
            table.orders,
            table.ltv,
            table.avgTicket,
            table.optIn,
            table.tags,
            table.open,
          ]}
          rows={list.page.items.map((customer) => ({
            key: customer.id,
            cells: [
              `${customer.fullName} · ${customer.email}`,
              texts.segments[customer.metrics.segment],
              customer.metrics.orderCount,
              money(customer.metrics.ltvMxnCents),
              money(customer.metrics.avgTicketMxnCents),
              customer.marketingOptIn
                ? texts.optInStatus.yes
                : texts.optInStatus.no,
              customer.tags.map((tag) => tag.name).join(', ') || '—',
              <Button
                icon={Eye}
                key="open"
                type="button"
                onClick={() => onOpen(customer.id)}
                aria-label={`${table.open}: ${customer.fullName}`}
                variant="link"
                className="self-start"
              >
                {table.open}
              </Button>,
            ],
          }))}
        />
      )}
      <CursorPager
        texts={words.pager}
        stack={stack}
        nextCursor={list.page?.nextCursor ?? null}
        truncated={list.page?.truncated === true}
      />
    </section>
  );
}

/** The two tabs of the console. */
const TABS = ['customers', 'tags'] as const;

/**
 * The CRM console.
 *
 * @param canWrite - Whether the account may write notes and manage tags (`crm:write`).
 * @param words - The texts (`account.crm`, `account.cursorPager`, the order statuses and the word
 *   that introduces an example) and the language of the page, for amounts and dates.
 */
export function AccountCrmConsole({
  canWrite,
  ...words
}: Readonly<CrmWords & { canWrite: boolean }>) {
  const { texts } = words;
  const [tab, setTab] = useState<(typeof TABS)[number]>('customers');
  const [openId, setOpenId] = useState<string | null>(null);
  const [tagsRound, setTagsRound] = useState(0);
  const tags = useActiveTags(tagsRound);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{texts.title}</h2>
        <p className="text-petroleo/80">{texts.intro}</p>
      </div>
      <ConsoleTabs
        label={texts.title}
        prefix="crm"
        tabs={TABS.map((name) => [name, texts.tabs[name]] as const)}
        open={tab}
        onOpen={(name) => {
          setOpenId(null);
          setTab(name);
        }}
      >
        {tab === 'tags' && (
          <CrmTagsTab
            words={words}
            canWrite={canWrite}
            onChanged={() => setTagsRound((value) => value + 1)}
          />
        )}
        {tab === 'customers' && openId !== null && (
          <CrmCustomerCard
            words={words}
            customerId={openId}
            activeTags={tags}
            canWrite={canWrite}
            onBack={() => setOpenId(null)}
          />
        )}
        {/* The directory stays mounted under an open card, so going back keeps its filters and page. */}
        {tab === 'customers' && (
          <div hidden={openId !== null}>
            <CustomersTab words={words} tags={tags} onOpen={setOpenId} />
          </div>
        )}
      </ConsoleTabs>
    </div>
  );
}
