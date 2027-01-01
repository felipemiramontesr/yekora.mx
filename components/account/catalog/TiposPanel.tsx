'use client';

import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Pencil,
  Plus,
  Save,
  X,
} from 'lucide-react';
import {
  type ReactNode,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import {
  createProductType,
  type FacetGroup,
  listFacets,
  listProductTypes,
  type ProductType,
  updateProductType,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import {
  type NoticeAction,
  type NoticeState,
  NoticeSlot,
} from '../../ui/ActionNotice';
import { Button } from '../../ui/Button';
import { EmptyList } from '../../ui/DataTable';
import { TextField } from '../../ui/TextField';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { EnglishDisclosure } from './EnglishDisclosure';
import { textOf } from './formHelpers';

/** A property a type asks for, as the form holds it: its place in the list is its order. */
interface AskedGroup {
  groupId: number;
  isRequired: boolean;
}

/** The list with the property at that place moved one place up (-1) or down (+1). */
function moved(asked: readonly AskedGroup[], at: number, by: -1 | 1) {
  const next = [...asked];
  [next[at], next[at + by]] = [next[at + by], next[at]];
  return next;
}

/** What the console writes of a type besides its slug, read from its form. */
function typeFieldsOf(form: HTMLFormElement, asked: readonly AskedGroup[]) {
  const data = new FormData(form);
  return {
    nameEs: textOf(data, 'nameEs'),
    nameEn: textOf(data, 'nameEn'),
    sortOrder: Number(textOf(data, 'sortOrder')),
    facetGroups: asked.map((one, index) => ({ ...one, sortOrder: index })),
  };
}

/**
 * Product types of the catalog (FC 147, K-150): every type, active or retired, with the properties
 * it asks for; a form to create one and, per type, editing it and retiring or reactivating it. The
 * slug is fixed once created. Types are an open list: a new kind of product needs no developer.
 *
 * @param texts - `account.catalog` texts.
 * @param onCatalogSaved - Called after each change the API saved, so the bar counts it (FC 116).
 * @param publishAction - «Publicar ahora», offered in the notice of a save.
 */
export function TiposPanel({
  texts,
  onCatalogSaved,
  publishAction,
}: Readonly<{
  texts: CatalogTexts;
  onCatalogSaved: () => void;
  publishAction?: NoticeAction;
}>) {
  const t = texts.types;
  const [types, setTypes] = useState<ProductType[] | null>(null);
  const [groups, setGroups] = useState<FacetGroup[]>([]);
  const [note, setNote] = useState<NoticeState>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [created, setCreated] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [kinds, facets] = await Promise.all([
      listProductTypes(),
      listFacets(),
    ]);
    const failed = [kinds, facets].find((result) => !result.ok);
    if (failed && !failed.ok)
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, failed.reason),
      });
    if (kinds.ok && facets.ok) {
      setTypes(kinds.data);
      setGroups(facets.data);
    }
  }, [texts]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Runs one write on the type of that name: says so while it runs, then reloads the list and
   * says how it went, naming the type (FC 100 F2).
   */
  async function run(
    write: () => ReturnType<typeof createProductType>,
    name: string,
    done: string
  ) {
    setBusy(true);
    setNote({ tone: 'pending', text: fill(t.savingNotice, { name }) });
    const result = await write();
    setBusy(false);
    if (!result.ok) {
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
      return false;
    }
    setNote({ tone: 'success', text: fill(done, { name }) });
    onCatalogSaved();
    setEditing(null);
    await load();
    return true;
  }

  async function create(form: HTMLFormElement, asked: readonly AskedGroup[]) {
    const fields = typeFieldsOf(form, asked);
    const slug = textOf(new FormData(form), 'slug');
    const done = await run(
      () => createProductType({ slug, ...fields }),
      fields.nameEs,
      t.created
    );
    // A new form, empty, in place of the one just sent.
    if (done) setCreated((count) => count + 1);
  }

  async function save(
    id: number,
    form: HTMLFormElement,
    asked: readonly AskedGroup[]
  ) {
    const fields = typeFieldsOf(form, asked);
    await run(() => updateProductType(id, fields), fields.nameEs, t.saved);
  }

  return (
    <section className="flex flex-col gap-6">
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
        action={publishAction}
      />
      {types === null && <output className="block">{t.loading}</output>}
      {types?.length === 0 && (
        <EmptyList>
          <p>{t.empty}</p>
        </EmptyList>
      )}
      {types?.map((type) => (
        <article
          key={type.id}
          aria-label={type.nameEs}
          className="flex flex-col gap-3 rounded-lg border border-petroleo/20 p-4"
        >
          <header className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold">{type.nameEs}</h2>
            <span className="text-sm">
              {type.nameEn} · {type.slug}
            </span>
            {!type.isActive && <span className="text-sm">{t.retired}</span>}
          </header>
          {editing === type.id ? (
            <TypeForm
              texts={texts}
              label={`${t.edit}: ${type.nameEs}`}
              type={type}
              groups={groups}
              onSubmit={(form, asked) => void save(type.id, form, asked)}
            >
              <div className="flex gap-3">
                <Button
                  icon={Save}
                  type="submit"
                  disabled={busy}
                  variant="link"
                >
                  {busy ? t.saving : t.save}
                </Button>
                <Button
                  icon={X}
                  onClick={() => setEditing(null)}
                  variant="link"
                >
                  {t.cancel}
                </Button>
              </div>
            </TypeForm>
          ) : (
            <TypeSummary
              texts={texts}
              type={type}
              groups={groups}
              busy={busy}
              onEdit={() => setEditing(type.id)}
              onToggle={() =>
                void run(
                  () =>
                    updateProductType(type.id, { isActive: !type.isActive }),
                  type.nameEs,
                  type.isActive ? t.retiredDone : t.reactivatedDone
                )
              }
            />
          )}
        </article>
      ))}
      {types !== null && (
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t.new}</h2>
          <TypeForm
            key={created}
            texts={texts}
            label={t.new}
            groups={groups}
            onSubmit={(form, asked) => void create(form, asked)}
          >
            <Button
              icon={Plus}
              type="submit"
              disabled={busy}
              variant="primary"
              className="self-start"
            >
              {busy ? t.creating : t.create}
            </Button>
          </TypeForm>
        </div>
      )}
    </section>
  );
}

/** What a type asks for, in order, and its actions. */
function TypeSummary({
  texts,
  type,
  groups,
  busy,
  onEdit,
  onToggle,
}: Readonly<{
  texts: CatalogTexts;
  type: ProductType;
  groups: readonly FacetGroup[];
  busy: boolean;
  onEdit: () => void;
  onToggle: () => void;
}>) {
  const t = texts.types;
  const toggle = type.isActive ? t.retire : t.reactivate;
  const asked = type.facetGroups.flatMap((link) => {
    const group = groups.find((one) => one.id === link.groupId);
    if (!group) return [];
    const marks = [
      ...(link.isRequired ? [t.required] : []),
      ...(group.isActive ? [] : [t.retired]),
    ];
    return [{ group, marks }];
  });
  return (
    <>
      {asked.length === 0 ? (
        <p className="text-sm">{t.asksNone}</p>
      ) : (
        <ol className="list-decimal pl-6 text-sm">
          {asked.map(({ group, marks }) => (
            <li key={group.id}>{[group.nameEs, ...marks].join(' · ')}</li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap gap-4">
        <Button
          icon={Pencil}
          aria-label={`${t.edit}: ${type.nameEs}`}
          onClick={onEdit}
          variant="link"
        >
          {t.edit}
        </Button>
        <Button
          icon={type.isActive ? Archive : ArchiveRestore}
          disabled={busy}
          aria-label={`${toggle}: ${type.nameEs}`}
          onClick={onToggle}
          variant="link"
        >
          {toggle}
        </Button>
      </div>
    </>
  );
}

/** The form of a type, empty for a new one or filled for an edit; its buttons are its children. */
function TypeForm({
  texts,
  label,
  type,
  groups,
  onSubmit,
  children,
}: Readonly<{
  texts: CatalogTexts;
  label: string;
  type?: ProductType;
  groups: readonly FacetGroup[];
  onSubmit: (form: HTMLFormElement, asked: readonly AskedGroup[]) => void;
  children: ReactNode;
}>) {
  const t = texts.types;
  const base = useId();
  const [asked, setAsked] = useState<readonly AskedGroup[]>(
    (type?.facetGroups ?? []).map(({ groupId, isRequired }) => ({
      groupId,
      isRequired,
    }))
  );
  const guide = (name: keyof typeof t.fields) => ({
    id: `${base}-${name}`,
    label: t[name],
    ...t.fields[name],
    exampleLabel: texts.exampleLabel,
  });
  return (
    <form
      onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit(event.currentTarget, asked);
      }}
      aria-label={label}
      className="flex max-w-xl flex-col gap-3"
    >
      {!type && (
        <TextField
          {...guide('slug')}
          input={{
            name: 'slug',
            required: true,
            maxLength: 60,
            pattern: '[a-z0-9]+(-[a-z0-9]+)*',
          }}
        />
      )}
      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{texts.bilingual.name}</legend>
        <TextField
          {...guide('nameEs')}
          input={{
            name: 'nameEs',
            required: true,
            maxLength: 100,
            defaultValue: type?.nameEs,
          }}
        />
        <EnglishDisclosure
          label={texts.bilingual.englishRequired}
          filled={Boolean(type?.nameEn)}
        >
          <TextField
            {...guide('nameEn')}
            input={{
              name: 'nameEn',
              required: true,
              maxLength: 100,
              defaultValue: type?.nameEn,
            }}
          />
        </EnglishDisclosure>
      </fieldset>
      <TextField
        {...guide('order')}
        input={{
          name: 'sortOrder',
          type: 'number',
          required: true,
          min: -1000,
          max: 1000,
          defaultValue: type?.sortOrder ?? 0,
        }}
      />
      <AskedGroups
        texts={texts}
        groups={groups}
        asked={asked}
        onChange={setAsked}
      />
      {children}
    </form>
  );
}

/**
 * The properties a type asks for, in the order of the product form: each one moves, is required or
 * not, and leaves; the active ones it lacks are offered below. One that needs a document says why
 * it cannot be required (FC 147 T1.1). A retired one the type already had stays until removed.
 */
function AskedGroups({
  texts,
  groups,
  asked,
  onChange,
}: Readonly<{
  texts: CatalogTexts;
  groups: readonly FacetGroup[];
  asked: readonly AskedGroup[];
  onChange: (next: readonly AskedGroup[]) => void;
}>) {
  const t = texts.types;
  const offered = groups.filter(
    (group) => group.isActive && !asked.some((one) => one.groupId === group.id)
  );
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="font-semibold">{t.asks}</legend>
      <p className="text-sm">{t.asksHelp}</p>
      {asked.length > 0 && (
        <ol className="flex flex-col gap-2">
          {asked.map((one, index) => (
            <AskedRow
              key={one.groupId}
              texts={texts}
              group={groups.find((group) => group.id === one.groupId)}
              required={one.isRequired}
              first={index === 0}
              last={index === asked.length - 1}
              onRequire={(isRequired) =>
                onChange(
                  asked.map((other) =>
                    other === one ? { ...one, isRequired } : other
                  )
                )
              }
              onMove={(by) => onChange(moved(asked, index, by))}
              onRemove={() => onChange(asked.filter((other) => other !== one))}
            />
          ))}
        </ol>
      )}
      {offered.length === 0 ? (
        <p className="text-sm">{t.noGroups}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {offered.map((group) => (
            <Button
              key={group.id}
              icon={Plus}
              size="sm"
              onClick={() =>
                onChange([...asked, { groupId: group.id, isRequired: false }])
              }
            >
              {fill(t.add, { name: group.nameEs })}
            </Button>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** One property a type asks for, with its place, whether it is required, and how it leaves. */
function AskedRow({
  texts,
  group,
  required,
  first,
  last,
  onRequire,
  onMove,
  onRemove,
}: Readonly<{
  texts: CatalogTexts;
  group: FacetGroup | undefined;
  required: boolean;
  first: boolean;
  last: boolean;
  onRequire: (required: boolean) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}>) {
  const t = texts.types;
  if (!group) return null;
  const named = { name: group.nameEs };
  return (
    <li className="flex flex-col gap-1 rounded-md border border-petroleo/20 bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4">
        <span className="font-medium">
          {group.nameEs}
          {!group.isActive && ` · ${t.retired}`}
        </span>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={required}
            disabled={group.requiresDocument === true}
            onChange={(event) => onRequire(event.currentTarget.checked)}
            aria-label={fill(t.requiredOf, named)}
            className="size-6"
          />
          {t.required}
        </label>
        <span className="ml-auto flex">
          <Button
            icon={ArrowUp}
            size="sm"
            variant="ghost"
            disabled={first}
            aria-label={fill(t.up, named)}
            onClick={() => onMove(-1)}
          />
          <Button
            icon={ArrowDown}
            size="sm"
            variant="ghost"
            disabled={last}
            aria-label={fill(t.down, named)}
            onClick={() => onMove(1)}
          />
          <Button
            icon={X}
            size="sm"
            variant="ghost"
            aria-label={fill(t.remove, named)}
            onClick={onRemove}
          />
        </span>
      </div>
      {group.requiresDocument && <p className="text-sm">{t.documentNote}</p>}
    </li>
  );
}
