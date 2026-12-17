'use client';

/**
 * «Etiquetas» of the CRM console (FC 087 T1.1, T1.4): the tags by name, by cursor, and with
 * `crm:write` the form of a new one and the way to retire or reactivate each. A tag is never
 * erased, and its slug never changes once it exists.
 *
 * @module
 */
import { Plus, Power, SearchX } from 'lucide-react';
import { type SubmitEvent, useId, useState } from 'react';
import { CRM_TAG_SLUG_PATTERN, type CrmTag } from '@/lib/account/crmTypes';
import {
  type CrmFailure,
  createCrmTag,
  listCrmTags,
  patchCrmTag,
} from '@/lib/api/crmClient';
import { fill } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../../ui/ActionNotice';
import { CursorPager, useCursorStack } from '../../ui/CursorPager';
import { SearchBox, useServerSearch } from '../../ui/DataTable';
import { Field } from '../../ui/Field';
import { ListState, useListPage, WriteNotice } from '../consoleParts';
import { FIELD } from '../usersShared';
import { type CrmWords, failureText, useCrmWrite } from './crmShared';
import { Button } from '../../ui/Button';

/** The fields of a new tag, each with its limit. */
const TAG_FIELDS = [
  ['slug', 48],
  ['name', 64],
  ['description', 240],
] as const;

/** The draft of a new tag. */
type TagDraft = Record<(typeof TAG_FIELDS)[number][0], string>;

/** The form of a new tag (T1.1): its slug, its name and, optionally, its description. */
function TagForm({
  words,
  onSaved,
}: Readonly<{ words: CrmWords; onSaved: (name: string) => void }>) {
  const { tags: texts, detail } = words.texts;
  const write = useCrmWrite(words.texts);
  const base = useId();
  const [draft, setDraft] = useState<TagDraft>({
    slug: '',
    name: '',
    description: '',
  });
  const name = draft.name.trim();
  const description = draft.description.trim();
  const ready = CRM_TAG_SLUG_PATTERN.test(draft.slug) && name.length >= 2;
  const fieldTexts = {
    slug: [texts.slugLabel, texts.slugDescription, texts.slugExample],
    name: [texts.nameLabel, texts.nameDescription, texts.nameExample],
    description: [
      texts.descriptionLabel,
      texts.descriptionHelp,
      texts.descriptionExample,
    ],
  } as const;

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await write.send((key) =>
      createCrmTag(
        {
          slug: draft.slug,
          name,
          ...(description === '' ? {} : { description }),
        },
        key
      )
    );
    if (saved === null) return;
    setDraft({ slug: '', name: '', description: '' });
    onSaved(name);
  }

  return (
    <form
      noValidate
      aria-label={texts.newTitle}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-md flex-col gap-4"
    >
      <h4 className="font-semibold">{texts.newTitle}</h4>
      <WriteNotice
        write={write}
        working={fill(texts.savingNotice, { name })}
        dismissLabel={words.texts.dismiss}
      />
      {TAG_FIELDS.map(([field, limit]) => {
        const [label, hint, example] = fieldTexts[field];
        return (
          <Field
            key={field}
            id={`${base}-${field}`}
            label={label}
            description={hint}
            example={example}
            exampleLabel={words.exampleLabel}
          >
            {(control) => (
              <input
                {...control}
                value={draft[field]}
                maxLength={limit}
                autoCapitalize={field === 'slug' ? 'none' : undefined}
                onChange={(event) => {
                  write.edited();
                  setDraft({ ...draft, [field]: event.target.value });
                }}
                className={FIELD}
              />
            )}
          </Field>
        );
      })}
      <Button
        icon={Plus}
        type="submit"
        disabled={!ready || write.busy}
        aria-busy={write.busy}
        variant="primary"
        className="self-start"
      >
        {write.busy ? detail.working : texts.create}
      </Button>
    </form>
  );
}

/** Retires or reactivates one tag (T1.4). */
function ActiveToggle({
  words,
  tag,
  onDone,
}: Readonly<{
  words: CrmWords;
  tag: CrmTag;
  onDone: (text: string) => void;
}>) {
  const { tags: texts } = words.texts;
  const write = useCrmWrite(words.texts);
  return (
    <>
      <Button
        icon={Power}
        type="button"
        disabled={write.busy}
        aria-busy={write.busy}
        onClick={() =>
          void write
            .send((key) =>
              patchCrmTag(tag.id, { isActive: !tag.isActive }, key)
            )
            .then((saved) => {
              if (saved !== null)
                onDone(
                  fill(tag.isActive ? texts.deactivated : texts.activated, {
                    name: tag.name,
                  })
                );
            })
        }
        variant="link"
        className="self-start"
      >
        {tag.isActive ? texts.deactivate : texts.activate}
      </Button>
      <WriteNotice
        write={write}
        working={fill(texts.savingNotice, { name: tag.name })}
        dismissLabel={words.texts.dismiss}
      />
    </>
  );
}

/**
 * The tags of the CRM.
 *
 * @param words - The texts and the language of the page.
 * @param canWrite - Whether the account may create, retire or reactivate tags.
 * @param onChanged - Tells the console the active tags changed.
 */
export function CrmTagsTab({
  words,
  canWrite,
  onChanged,
}: Readonly<{
  words: CrmWords;
  canWrite: boolean;
  onChanged: () => void;
}>) {
  const { tags: texts, errors, table } = words.texts;
  const stack = useCursorStack();
  const [note, setNote] = useState<NoticeState>(null);
  const { search, query } = useServerSearch(texts.search, stack.reset);
  const list = useListPage<CrmTag, CrmFailure>(
    (cursor) => listCrmTags({ q: query, lang: words.locale, cursor }),
    stack,
    {
      describe: (reason) => failureText(words.texts, reason),
      invalidCursor: errors.unknown,
    },
    query
  );
  const done = (text: string) => {
    setNote({ tone: 'success', text });
    list.reload();
    onChanged();
  };

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-lg font-semibold">{texts.title}</h3>
      <p className="text-petroleo/80">{texts.intro}</p>
      <NoticeSlot
        notice={note}
        dismissLabel={words.texts.dismiss}
        onDismiss={() => setNote(null)}
      />
      {canWrite && (
        <TagForm
          words={words}
          onSaved={(name) => done(fill(texts.created, { name }))}
        />
      )}
      <SearchBox search={search} />
      <ListState
        loading={table.loading}
        empty={query === '' ? texts.empty : undefined}
        error={list.error}
        page={list.page}
      />
      {query !== '' && list.page?.items.length === 0 && (
        <output className="flex items-center gap-2 text-petroleo/80">
          <SearchX aria-hidden="true" focusable="false" size={18} />
          {search.noMatches}
        </output>
      )}
      <ul
        aria-busy={list.busy}
        className={`flex flex-col gap-3${list.busy ? ' opacity-60' : ''}`}
      >
        {list.page?.items.map((tag) => (
          <li key={tag.id} className="border-t border-petroleo/20 pt-3">
            <p className="font-semibold break-words">
              {`${tag.name} · ${tag.slug} · ${tag.isActive ? texts.active : texts.inactive}`}
            </p>
            {tag.description && (
              <p className="break-words">{tag.description}</p>
            )}
            {canWrite && <ActiveToggle words={words} tag={tag} onDone={done} />}
          </li>
        ))}
      </ul>
      <CursorPager
        texts={words.pager}
        stack={stack}
        nextCursor={list.page?.nextCursor ?? null}
        truncated={list.page?.truncated === true}
      />
    </section>
  );
}
