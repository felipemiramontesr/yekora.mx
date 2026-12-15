'use client';

/**
 * «Clientes (CRM)» of `/cuenta/clientes/` (FC 087 F2, T2.7): the customer directory by cursor,
 * searched on the server by any word a row shows (FC 105 F2) and filtered by a tag and by consent; the 360° card of one
 * customer; and the tags. Writing a note and giving, taking off, creating or retiring a tag are
 * offered only with `crm:write`, as a convenience: the API decides.
 *
 * @module
 */
import { type SubmitEvent, useEffect, useId, useState } from 'react';
import type { CrmCustomer, CrmTag } from '@/lib/account/crmTypes';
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
import { CrmTagsTab } from './crm/CrmTagsTab';
import { SECTION_BUTTON, SECTION_LINK } from './sectionParts';

/** The most tags a picker offers: one page of the active ones, by name. */
const PICKER_TAGS = 100;

/** The consent filter: everybody, only who accepts campaign mail, or only who does not. */
const OPT_IN = ['all', 'yes', 'no'] as const;

/** The filters of the directory; the words searched go apart, as the person types them. */
interface Filters {
  tagSlug: string;
  optIn: (typeof OPT_IN)[number];
}

/** No filter at all. */
const NO_FILTERS: Filters = { tagSlug: '', optIn: 'all' };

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

/** The filters of the directory: a tag and the consent. */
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
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const set = (next: Partial<Filters>) => setDraft({ ...draft, ...next });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    onApply(draft);
  }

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
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={SECTION_BUTTON}>
          {texts.apply}
        </button>
        <button
          type="button"
          onClick={() => {
            setDraft(NO_FILTERS);
            onApply(NO_FILTERS);
          }}
          className={SECTION_LINK}
        >
          {texts.clear}
        </button>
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
              <button
                key="open"
                type="button"
                onClick={() => onOpen(customer.id)}
                aria-label={`${table.open}: ${customer.fullName}`}
                className={SECTION_LINK}
              >
                {table.open}
              </button>,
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
