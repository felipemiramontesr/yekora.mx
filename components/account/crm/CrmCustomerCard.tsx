'use client';

/**
 * The 360° card of one customer (FC 087 T2.1, T1.2, T1.3): who they are, whether they accept
 * campaign mail (read only: only they change it, FC 080), what they are worth, their tags, the
 * staff's notes by cursor and their last orders. Giving or taking off a tag and writing a note
 * are offered only with `crm:write`; the API decides.
 *
 * @module
 */
import { ArrowLeft, StickyNote, Tag, X } from 'lucide-react';
import {
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useId,
  useState,
} from 'react';
import type { CrmCustomerDetail, CrmTag } from '@/lib/account/crmTypes';
import {
  addCustomerNote,
  assignCustomerTag,
  readCustomer,
  removeCustomerTag,
} from '@/lib/api/crmClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { CursorPager, useCursorStack } from '../../ui/CursorPager';
import { Field } from '../../ui/Field';
import { when } from '../AccountOrders';
import { WriteNotice } from '../consoleParts';
import { FIELD } from '../usersShared';
import { type CrmWords, failureText, useCrmWrite } from './crmShared';
import { CrmTagPicker } from './CrmTagPicker';
import { Button } from '../../ui/Button';

/** One fact of the card: its name and its value. */
function Fact({ name, value }: Readonly<{ name: string; value: ReactNode }>) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="font-semibold">{name}:</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** One part of the card, named by its heading. */
function Part({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h3 id={id} className="text-lg font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Who the customer is and what they are worth. */
function Profile({
  words,
  card,
}: Readonly<{ words: CrmWords; card: CrmCustomerDetail }>) {
  const { texts, locale } = words;
  const { detail, table, segments, optInStatus } = texts;
  const money = (cents: number) => formatMoney(cents, 'MXN', locale);
  return (
    <>
      <dl className="flex flex-col gap-1">
        <Fact name={detail.email} value={card.email} />
        <Fact name={detail.phone} value={card.phone ?? detail.phoneEmpty} />
        <Fact name={detail.joinedAt} value={when(card.createdAt, locale)} />
        <Fact
          name={detail.lastOrderAt}
          value={
            card.metrics.lastOrderAt === null
              ? detail.neverOrdered
              : when(card.metrics.lastOrderAt, locale)
          }
        />
        <Fact
          name={detail.marketingOptIn}
          value={card.marketingOptIn ? optInStatus.yes : optInStatus.no}
        />
      </dl>
      <Part title={detail.metricsTitle}>
        <dl className="flex flex-col gap-1">
          <Fact name={table.segment} value={segments[card.metrics.segment]} />
          <Fact name={table.orders} value={card.metrics.orderCount} />
          <Fact name={table.ltv} value={money(card.metrics.ltvMxnCents)} />
          <Fact
            name={table.avgTicket}
            value={money(card.metrics.avgTicketMxnCents)}
          />
        </dl>
      </Part>
    </>
  );
}

/** The tags the customer carries, and the ways to give or take one off. */
function Tags({
  words,
  card,
  activeTags,
  canWrite,
  onChanged,
}: Readonly<{
  words: CrmWords;
  card: CrmCustomerDetail;
  activeTags: readonly CrmTag[];
  canWrite: boolean;
  onChanged: (text: string) => void;
}>) {
  const { detail, tags: tagTexts } = words.texts;
  const write = useCrmWrite(words.texts);
  const offered = activeTags.filter(
    (tag) => !card.tags.some((held) => held.id === tag.id)
  );
  const [chosen, setChosen] = useState('');
  // The choice holds while its tag is still offered; otherwise the first one is.
  const picked =
    offered.find((tag) => String(tag.id) === chosen) ?? offered.at(0);

  async function assign(tag: Pick<CrmTag, 'id' | 'name'>) {
    const saved = await write.send((key) =>
      assignCustomerTag(card.id, tag.id, key)
    );
    if (saved !== null)
      onChanged(
        fill(detail.tagAssigned, { name: card.fullName, tag: tag.name })
      );
  }

  async function remove(tag: Pick<CrmTag, 'id' | 'name'>) {
    const saved = await write.send((key) =>
      removeCustomerTag(card.id, tag.id, key)
    );
    if (saved !== null)
      onChanged(
        fill(detail.tagRemoved, { name: card.fullName, tag: tag.name })
      );
  }

  return (
    <Part title={detail.tagsTitle}>
      <WriteNotice
        write={write}
        working={fill(detail.savingNotice, { name: card.fullName })}
        dismissLabel={words.texts.dismiss}
      />
      {card.tags.length === 0 && <p>{detail.noTags}</p>}
      <ul className="flex flex-wrap gap-3">
        {card.tags.map((tag) => (
          <li
            key={tag.id}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-petroleo/30 px-3 py-1"
          >
            <span>
              {tag.isActive ? tag.name : `${tag.name} (${tagTexts.inactive})`}
            </span>
            {canWrite && (
              <Button
                icon={X}
                type="button"
                disabled={write.busy}
                aria-busy={write.busy}
                onClick={() => void remove(tag)}
                variant="link"
                className="self-start"
              >
                {fill(detail.removeTag, { name: tag.name })}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canWrite && picked && (
        <div className="flex flex-wrap items-end gap-3">
          <CrmTagPicker
            label={detail.assignTagLabel}
            none={null}
            tags={offered}
            value={String(picked.id)}
            valueOf={(tag) => String(tag.id)}
            onChange={(value) => {
              write.edited();
              setChosen(value);
            }}
          />
          <Button
            icon={Tag}
            type="button"
            disabled={write.busy}
            aria-busy={write.busy}
            onClick={() => void assign(picked)}
            variant="primary"
            className="self-start"
          >
            {write.busy ? detail.working : detail.assignTagButton}
          </Button>
        </div>
      )}
    </Part>
  );
}

/** The form of a new note (T1.3): 3 to 1000 characters, trimmed. */
function NoteForm({
  words,
  customerId,
  customerName,
  onSaved,
}: Readonly<{
  words: CrmWords;
  customerId: string;
  customerName: string;
  onSaved: () => void;
}>) {
  const { detail } = words.texts;
  const write = useCrmWrite(words.texts);
  const base = useId();
  const [body, setBody] = useState('');
  const ready = body.trim().length >= 3;

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await write.send((key) =>
      addCustomerNote(customerId, body.trim(), key)
    );
    if (saved === null) return;
    setBody('');
    onSaved();
  }

  return (
    <form
      noValidate
      aria-label={detail.noteLabel}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-xl flex-col gap-3"
    >
      <WriteNotice
        write={write}
        working={fill(detail.savingNotice, { name: customerName })}
        dismissLabel={words.texts.dismiss}
      />
      <Field
        id={`${base}-note`}
        label={detail.noteLabel}
        description={detail.noteDescription}
        example={detail.noteExample}
        exampleLabel={words.exampleLabel}
      >
        {(control) => (
          <textarea
            {...control}
            value={body}
            maxLength={1000}
            rows={3}
            onChange={(event) => {
              write.edited();
              setBody(event.target.value);
            }}
            className={`${FIELD} py-2`}
          />
        )}
      </Field>
      <Button
        icon={StickyNote}
        type="submit"
        disabled={!ready || write.busy}
        aria-busy={write.busy}
        variant="primary"
        className="self-start"
      >
        {write.busy ? detail.working : detail.addNote}
      </Button>
    </form>
  );
}

/** The staff's notes, newest first, by cursor, and the form of a new one. */
function Notes({
  words,
  card,
  canWrite,
  stack,
  onSaved,
}: Readonly<{
  words: CrmWords;
  card: CrmCustomerDetail;
  canWrite: boolean;
  stack: ReturnType<typeof useCursorStack>;
  onSaved: () => void;
}>) {
  const { detail } = words.texts;
  return (
    <Part title={detail.notesTitle}>
      {canWrite && (
        <NoteForm
          words={words}
          customerId={card.id}
          customerName={card.fullName}
          onSaved={onSaved}
        />
      )}
      {card.notes.items.length === 0 && <p>{detail.noNotes}</p>}
      <ul className="flex flex-col gap-3">
        {card.notes.items.map((note) => (
          <li key={note.id} className="border-t border-petroleo/20 pt-2">
            <p className="break-words whitespace-pre-line">{note.body}</p>
            <p className="text-sm text-petroleo/80">
              {`${note.authorName} · ${when(note.createdAt, words.locale)}`}
            </p>
          </li>
        ))}
      </ul>
      <CursorPager
        texts={words.pager}
        stack={stack}
        nextCursor={card.notes.nextCursor}
      />
    </Part>
  );
}

/** The last orders of the customer, newest first. */
function RecentOrders({
  words,
  card,
}: Readonly<{ words: CrmWords; card: CrmCustomerDetail }>) {
  const { texts, statuses, locale } = words;
  return (
    <Part title={texts.detail.ordersTitle}>
      {card.recentOrders.length === 0 && <p>{texts.detail.noOrders}</p>}
      <ul className="flex flex-col gap-2">
        {card.recentOrders.map((order) => (
          <li key={order.orderNumber} className="break-words">
            {[
              order.orderNumber,
              statuses[order.fulfillment ?? order.status],
              formatMoney(order.totalMxnCents, 'MXN', locale),
              when(order.createdAt, locale),
            ].join(' · ')}
          </li>
        ))}
      </ul>
    </Part>
  );
}

/**
 * The card of one customer, read again after each change, with its notes by cursor.
 *
 * @param words - The texts and the language of the page.
 * @param customerId - The customer.
 * @param activeTags - The active tags, to give one.
 * @param canWrite - Whether the account may write notes and give or take off tags.
 * @param onBack - Returns to the directory.
 */
export function CrmCustomerCard({
  words,
  customerId,
  activeTags,
  canWrite,
  onBack,
}: Readonly<{
  words: CrmWords;
  customerId: string;
  activeTags: readonly CrmTag[];
  canWrite: boolean;
  onBack: () => void;
}>) {
  const { texts } = words;
  const stack = useCursorStack();
  const [card, setCard] = useState<CrmCustomerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const [round, setRound] = useState(0);
  const { cursor } = stack;

  useEffect(() => {
    let current = true;
    void readCustomer(customerId, cursor).then((result) => {
      if (!current) return;
      if (result.ok) {
        setCard(result.data);
        setError(null);
        return;
      }
      setError(failureText(texts, result.reason));
      if (result.reason === 'INVALID_CURSOR') stack.reset();
    });
    return () => {
      current = false;
    };
    // The card is named by the customer, the page of its notes and the reloads asked for.
  }, [customerId, cursor, round]);

  const changed = (text: string) => {
    setNote({ tone: 'success', text });
    setRound((value) => value + 1);
  };

  return (
    <div className="flex flex-col gap-6">
      <Button
        icon={ArrowLeft}
        type="button"
        onClick={onBack}
        variant="link"
        className="self-start"
      >
        {texts.detail.back}
      </Button>
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      {card === null && !error && (
        <output className="block">{texts.table.loading}</output>
      )}
      {card && (
        <>
          <h2 className="text-xl font-semibold break-words">
            {fill(texts.detail.title, { name: card.fullName })}
          </h2>
          <Profile words={words} card={card} />
          <Tags
            words={words}
            card={card}
            activeTags={activeTags}
            canWrite={canWrite}
            onChanged={changed}
          />
          <Notes
            words={words}
            card={card}
            canWrite={canWrite}
            stack={stack}
            onSaved={() => {
              stack.reset();
              changed(fill(texts.detail.noteSaved, { name: card.fullName }));
            }}
          />
          <RecentOrders words={words} card={card} />
        </>
      )}
    </div>
  );
}
