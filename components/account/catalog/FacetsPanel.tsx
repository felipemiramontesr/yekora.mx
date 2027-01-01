'use client';

import { Archive, ArchiveRestore, Pencil, Plus, Save, X } from 'lucide-react';
import {
  type ComponentProps,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import {
  type CatalogFailure,
  createFacetGroup,
  createFacetValue,
  type FacetGroup,
  listFacets,
  updateFacetGroup,
  updateFacetValue,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import { FACET_ROLES, type FacetRole } from '@/lib/catalog/productTypeRules';
import {
  type NoticeAction,
  type NoticeState,
  NoticeSlot,
} from '../../ui/ActionNotice';
import { DataTable, EmptyList, useLocalSearch } from '../../ui/DataTable';
import { Field } from '../../ui/Field';
import { TextField } from '../../ui/TextField';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { EnglishDisclosure } from './EnglishDisclosure';
import { FIELD, textOf } from './formHelpers';
import { Button } from '../../ui/Button';

/** `account.catalog.facets` texts, with the word that introduces an example. */
type Texts = CatalogTexts['facets'] & {
  exampleLabel: string;
  bilingual: CatalogTexts['bilingual'];
};

/**
 * A guided text field of this panel (FC 050 T2.1): its label, how to fill it in with the simplest
 * example, from `account.catalog.facets.fields`, and the attributes of its input.
 */
function PanelField({
  texts,
  id,
  name,
  label,
  input,
}: Readonly<{
  texts: Texts;
  id: string;
  name: keyof Texts['fields'];
  label: string;
  input: ComponentProps<typeof TextField>['input'];
}>) {
  return (
    <TextField
      id={id}
      label={label}
      {...texts.fields[name]}
      exampleLabel={texts.exampleLabel}
      input={input}
    />
  );
}

/** One value of a group. */
type FacetValue = FacetGroup['values'][number];

/** A write that either worked or says why not. */
type Outcome =
  { ok: true } | { ok: false; reason: CatalogFailure; productCount?: number };

/** What a code of a group or a value looks like: lowercase, digits, hyphens and underscores. */
const CODE_PATTERN = String.raw`[a-z0-9]+([\-_][a-z0-9]+)*`;

/**
 * The yes/no flags of a group: its field name, the text key that names it, and its default. What is
 * required is said by each product type (FC 147), not here.
 */
const FLAGS = [
  ['isOrdered', 'ordered', false],
  ['isFilterable', 'filterable', true],
  ['showOnLanding', 'landing', false],
] as const;

/** The role a list says; anything else is descriptive, as the API takes it. */
const roleOf = (value: string): FacetRole =>
  value === 'variant_axis' ? value : 'descriptive';

/** What a group form carries besides the code, read from its fields. */
function groupFieldsOf(form: HTMLFormElement) {
  const data = new FormData(form);
  return {
    nameEs: textOf(data, 'nameEs'),
    nameEn: textOf(data, 'nameEn'),
    sortOrder: Number(textOf(data, 'sortOrder')),
    isOrdered: data.has('isOrdered'),
    isFilterable: data.has('isFilterable'),
    showOnLanding: data.has('showOnLanding'),
    role: roleOf(textOf(data, 'role')),
    requiresDocument: data.has('requiresDocument'),
  };
}

/** What a value form carries besides the code, read from its fields. */
function valueFieldsOf(form: HTMLFormElement) {
  const data = new FormData(form);
  return {
    valueEs: textOf(data, 'valueEs'),
    valueEn: textOf(data, 'valueEn'),
    sortOrder: Number(textOf(data, 'sortOrder')),
  };
}

/**
 * Product properties of the catalog (FC 029 F2b, F3; FC 048): every group, active or retired, with
 * its values; a form to create a group; per group, editing its names, flags and order and
 * retiring or reactivating it; per value, relabelling it, retiring or reactivating it (FC 147) and
 * adding new ones. The code of a group
 * or a value is fixed once created, because published pages may name it. No group is locked.
 *
 * @param texts - `account.catalog` texts.
 * @param onCatalogSaved - Called after each change the API saved, so the bar counts it (FC 116).
 * @param publishAction - «Publicar ahora», offered in the notice of a save.
 */
export function FacetsPanel({
  texts,
  onCatalogSaved,
  publishAction,
}: Readonly<{
  texts: CatalogTexts;
  onCatalogSaved: () => void;
  publishAction?: NoticeAction;
}>) {
  const t: Texts = {
    ...texts.facets,
    exampleLabel: texts.exampleLabel,
    bilingual: texts.bilingual,
  };
  const base = useId();
  const [groups, setGroups] = useState<FacetGroup[] | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const [editingGroup, setEditingGroup] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState<number | null>(null);
  const [created, setCreated] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await listFacets();
    if (result.ok) setGroups(result.data);
    else
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
  }, [texts]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Runs one write on the group or value of that name: says so while it runs, then reloads the
   * list and says how it went, naming it (FC 100 F2).
   */
  async function run(
    write: () => Promise<Outcome>,
    names: { name: string; group?: string },
    done: string
  ) {
    setBusy(true);
    setNote({ tone: 'pending', text: fill(t.savingNotice, names) });
    const result = await write();
    setBusy(false);
    if (!result.ok) {
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason, result.productCount),
      });
      return false;
    }
    setNote({ tone: 'success', text: fill(done, names) });
    onCatalogSaved();
    setEditingGroup(null);
    setEditingValue(null);
    await load();
    return true;
  }

  async function create(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = textOf(new FormData(form), 'code');
    const fields = groupFieldsOf(form);
    const done = await run(
      () => createFacetGroup({ code, ...fields }),
      { name: fields.nameEs },
      t.groupCreated
    );
    if (!done) return;
    form.reset();
    setCreated((count) => count + 1);
  }

  return (
    <section className="flex flex-col gap-6">
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
        action={publishAction}
      />
      {groups === null && <output className="block">{texts.loading}</output>}
      {groups?.length === 0 && (
        <EmptyList>
          <p>{t.empty}</p>
        </EmptyList>
      )}
      {groups?.map((group) => (
        <GroupCard
          key={group.id}
          texts={t}
          group={group}
          busy={busy}
          editingGroup={editingGroup === group.id}
          editingValue={editingValue}
          onEditGroup={setEditingGroup}
          onEditValue={setEditingValue}
          onSaveGroup={(event) => {
            event.preventDefault();
            const fields = groupFieldsOf(event.currentTarget);
            void run(
              () => updateFacetGroup(group.id, fields),
              { name: fields.nameEs },
              t.groupSaved
            );
          }}
          onToggle={() =>
            void run(
              () => updateFacetGroup(group.id, { isActive: !group.isActive }),
              { name: group.nameEs },
              group.isActive ? t.groupRetired : t.groupReactivated
            )
          }
          onSaveValue={(event, id) => {
            event.preventDefault();
            const fields = valueFieldsOf(event.currentTarget);
            void run(
              () => updateFacetValue(id, fields),
              { name: fields.valueEs },
              t.valueSaved
            );
          }}
          onToggleValue={(value) => {
            const isActive = value.isActive === false;
            void run(
              () => updateFacetValue(value.id, { isActive }),
              { name: value.valueEs },
              isActive ? t.valueReactivated : t.valueRetired
            );
          }}
          onAddValue={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const code = textOf(new FormData(form), 'code');
            const fields = valueFieldsOf(form);
            void run(
              () => createFacetValue(group.id, { code, ...fields }),
              { name: fields.valueEs, group: group.nameEs },
              t.valueAdded
            ).then((added) => added && form.reset());
          }}
        />
      ))}
      <form
        onSubmit={(event) => void create(event)}
        aria-label={t.newGroup}
        className="flex max-w-xl flex-col gap-3"
      >
        <h2 className="text-lg font-semibold">{t.newGroup}</h2>
        <p className="text-sm">{t.sizeHelp}</p>
        <PanelField
          texts={t}
          id={`${base}-code`}
          name="code"
          label={t.code}
          input={{
            name: 'code',
            required: true,
            maxLength: 50,
            pattern: CODE_PATTERN,
          }}
        />
        <GroupFields key={created} texts={t} idBase={`${base}-new`} />
        <Button
          icon={Plus}
          type="submit"
          disabled={busy}
          variant="primary"
          className="self-start"
        >
          {busy ? t.creating : t.createGroup}
        </Button>
      </form>
    </section>
  );
}

/** The names, order and flags of a group, empty for a new one or filled for an edit. */
function GroupFields({
  texts,
  group,
  idBase,
}: Readonly<{ texts: Texts; group?: FacetGroup; idBase: string }>) {
  return (
    <>
      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">{texts.bilingual.name}</legend>
        <PanelField
          texts={texts}
          id={`${idBase}-nameEs`}
          name="nameEs"
          label={texts.nameEs}
          input={{
            name: 'nameEs',
            required: true,
            maxLength: 100,
            defaultValue: group?.nameEs,
          }}
        />
        <EnglishDisclosure
          label={texts.bilingual.englishRequired}
          filled={Boolean(group?.nameEn)}
        >
          <PanelField
            texts={texts}
            id={`${idBase}-nameEn`}
            name="nameEn"
            label={texts.nameEn}
            input={{
              name: 'nameEn',
              required: true,
              maxLength: 100,
              defaultValue: group?.nameEn,
            }}
          />
        </EnglishDisclosure>
      </fieldset>
      <PanelField
        texts={texts}
        id={`${idBase}-order`}
        name="order"
        label={texts.order}
        input={{
          name: 'sortOrder',
          type: 'number',
          required: true,
          min: -1000,
          max: 1000,
          defaultValue: group?.sortOrder ?? 0,
        }}
      />
      <div className="flex flex-wrap gap-4">
        {FLAGS.map(([field, key, initial]) => (
          <label key={field} className="flex min-h-11 items-center gap-2">
            <input
              name={field}
              type="checkbox"
              className="size-6"
              defaultChecked={group ? group[field] : initial}
            />
            {texts.flags[key]}
          </label>
        ))}
      </div>
      <RoleAndDocument texts={texts} group={group} idBase={idBase} />
    </>
  );
}

/**
 * What a property is for and whether it needs a document (FC 147): a variant axis never needs one,
 * so its box goes off and says why. Before asking for documents, it tells how many products would
 * stop showing the property (P6).
 */
function RoleAndDocument({
  texts,
  group,
  idBase,
}: Readonly<{ texts: Texts; group?: FacetGroup; idBase: string }>) {
  const [role, setRole] = useState<FacetRole>(group?.role ?? 'descriptive');
  const [asks, setAsks] = useState(group?.requiresDocument ?? false);
  const axis = role === 'variant_axis';
  const hidden = group?.undocumentedProductCount ?? 0;
  const warns = asks && !axis && !group?.requiresDocument && hidden > 0;
  return (
    <>
      <Field
        id={`${idBase}-role`}
        label={texts.role}
        {...texts.fields.role}
        exampleLabel={texts.exampleLabel}
      >
        {(control) => (
          <select
            {...control}
            name="role"
            value={role}
            onChange={(event) => setRole(roleOf(event.currentTarget.value))}
            className={`${FIELD} w-full min-w-0`}
          >
            {FACET_ROLES.map((one) => (
              <option key={one} value={one}>
                {texts.roles[one]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="flex flex-col gap-1">
        <label className="flex min-h-11 items-center gap-2">
          <input
            name="requiresDocument"
            type="checkbox"
            checked={asks && !axis}
            disabled={axis}
            onChange={(event) => setAsks(event.currentTarget.checked)}
            aria-describedby={`${idBase}-document-hint`}
            className="size-6"
          />
          {texts.requiresDocument}
        </label>
        <p id={`${idBase}-document-hint`} className="text-sm">
          {axis ? texts.documentNotForAxis : texts.requiresDocumentHelp}
        </p>
        {/* Read aloud as it appears, but no result of the form: that is the notice's (FC 100). */}
        <p aria-live="polite" className="text-sm font-medium">
          {warns &&
            fill(
              hidden === 1 ? texts.undocumentedOne : texts.undocumentedNotice,
              { n: String(hidden) }
            )}
        </p>
      </div>
    </>
  );
}

/** One group: its summary and actions, its values and the form to add one. */
function GroupCard({
  texts,
  group,
  busy,
  editingGroup,
  editingValue,
  onEditGroup,
  onEditValue,
  onSaveGroup,
  onToggle,
  onSaveValue,
  onToggleValue,
  onAddValue,
}: Readonly<{
  texts: Texts;
  group: FacetGroup;
  busy: boolean;
  editingGroup: boolean;
  editingValue: number | null;
  onEditGroup: (id: number | null) => void;
  onEditValue: (id: number | null) => void;
  onSaveGroup: (event: SubmitEvent<HTMLFormElement>) => void;
  onToggle: () => void;
  onSaveValue: (event: SubmitEvent<HTMLFormElement>, id: number) => void;
  onToggleValue: (value: FacetValue) => void;
  onAddValue: (event: SubmitEvent<HTMLFormElement>) => void;
}>) {
  const base = useId();
  const flags = [
    ...FLAGS.filter(([field]) => group[field]).map(
      ([, key]) => texts.flags[key]
    ),
    texts.roleShort[group.role ?? 'descriptive'],
    ...(group.requiresDocument ? [texts.requiresDocument] : []),
  ];
  return (
    <article
      aria-label={group.nameEs}
      className="flex flex-col gap-3 rounded-lg border border-petroleo/20 p-4"
    >
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">{group.nameEs}</h2>
        <span className="text-sm">
          {group.nameEn} · {group.code}
        </span>
        {!group.isActive && <span className="text-sm">{texts.retired}</span>}
      </header>
      {editingGroup ? (
        <form
          onSubmit={onSaveGroup}
          aria-label={`${texts.edit}: ${group.nameEs}`}
          className="flex max-w-xl flex-col gap-3"
        >
          <GroupFields texts={texts} group={group} idBase={`${base}-edit`} />
          <div className="flex gap-3">
            <Button icon={Save} type="submit" disabled={busy} variant="link">
              {busy ? texts.saving : texts.save}
            </Button>
            <Button
              icon={X}
              type="button"
              onClick={() => onEditGroup(null)}
              variant="link"
            >
              {texts.cancel}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          <p className="text-sm">{flags.join(' · ')}</p>
          <Button
            icon={Pencil}
            type="button"
            aria-label={`${texts.edit}: ${group.nameEs}`}
            onClick={() => onEditGroup(group.id)}
            variant="link"
          >
            {texts.edit}
          </Button>
          <Button
            icon={group.isActive ? Archive : ArchiveRestore}
            type="button"
            disabled={busy}
            aria-label={`${group.isActive ? texts.retire : texts.reactivate}: ${group.nameEs}`}
            onClick={onToggle}
            variant="link"
          >
            {group.isActive ? texts.retire : texts.reactivate}
          </Button>
        </div>
      )}
      <ValuesTable
        texts={texts}
        group={group}
        busy={busy}
        editingValue={editingValue}
        onEditValue={onEditValue}
        onSaveValue={onSaveValue}
        onToggleValue={onToggleValue}
      />
      <form
        onSubmit={onAddValue}
        aria-label={`${texts.newValue}: ${group.nameEs}`}
        className="flex flex-wrap items-end gap-3"
      >
        <PanelField
          texts={texts}
          id={`${base}-value-code`}
          name="valueCode"
          label={texts.code}
          input={{
            name: 'code',
            required: true,
            maxLength: 50,
            pattern: CODE_PATTERN,
          }}
        />
        <PanelField
          texts={texts}
          id={`${base}-value-es`}
          name="valueEs"
          label={texts.valueEs}
          input={{ name: 'valueEs', required: true, maxLength: 100 }}
        />
        <EnglishDisclosure
          label={texts.bilingual.englishRequired}
          filled={false}
        >
          <PanelField
            texts={texts}
            id={`${base}-value-en`}
            name="valueEn"
            label={texts.valueEn}
            input={{ name: 'valueEn', required: true, maxLength: 100 }}
          />
        </EnglishDisclosure>
        <PanelField
          texts={texts}
          id={`${base}-value-order`}
          name="valueOrder"
          label={texts.order}
          input={{
            name: 'sortOrder',
            type: 'number',
            required: true,
            min: -1000,
            max: 1000,
            defaultValue: 0,
          }}
        />
        <Button icon={Plus} type="submit" disabled={busy} variant="link">
          {busy ? texts.adding : texts.addValue}
        </Button>
      </form>
    </article>
  );
}

/** The values of a group, each one editable and, never erased, retired or reactivated (FC 147). */
function ValuesTable({
  texts,
  group,
  busy,
  editingValue,
  onEditValue,
  onSaveValue,
  onToggleValue,
}: Readonly<{
  texts: Texts;
  group: FacetGroup;
  busy: boolean;
  editingValue: number | null;
  onEditValue: (id: number | null) => void;
  onSaveValue: (event: SubmitEvent<HTMLFormElement>, id: number) => void;
  onToggleValue: (value: FacetValue) => void;
}>) {
  const base = useId();
  const search = useLocalSearch(texts.search);
  if (group.values.length === 0) return <p>{texts.noValues}</p>;
  return (
    <DataTable
      caption={`${texts.values}: ${group.nameEs}`}
      search={search}
      columns={[
        texts.code,
        texts.valueEs,
        texts.valueEn,
        { label: texts.order, align: 'end' },
        '',
      ]}
      rows={group.values.map((value) =>
        editingValue === value.id
          ? {
              key: value.id,
              span: (
                <form
                  onSubmit={(event) => onSaveValue(event, value.id)}
                  aria-label={`${texts.edit}: ${value.valueEs}`}
                  className="flex flex-wrap items-end gap-3 py-2"
                >
                  {group.role === 'variant_axis' && (
                    <p className="basis-full text-sm">
                      {texts.valueRenameNote}
                    </p>
                  )}
                  <PanelField
                    texts={texts}
                    id={`${base}-edit-es`}
                    name="valueEs"
                    label={texts.valueEs}
                    input={{
                      name: 'valueEs',
                      required: true,
                      maxLength: 100,
                      defaultValue: value.valueEs,
                    }}
                  />
                  <EnglishDisclosure
                    label={texts.bilingual.englishRequired}
                    filled={Boolean(value.valueEn)}
                  >
                    <PanelField
                      texts={texts}
                      id={`${base}-edit-en`}
                      name="valueEn"
                      label={texts.valueEn}
                      input={{
                        name: 'valueEn',
                        required: true,
                        maxLength: 100,
                        defaultValue: value.valueEn,
                      }}
                    />
                  </EnglishDisclosure>
                  <PanelField
                    texts={texts}
                    id={`${base}-edit-order`}
                    name="valueOrder"
                    label={texts.order}
                    input={{
                      name: 'sortOrder',
                      type: 'number',
                      required: true,
                      min: -1000,
                      max: 1000,
                      defaultValue: value.sortOrder,
                    }}
                  />
                  <Button
                    icon={Save}
                    type="submit"
                    disabled={busy}
                    variant="link"
                  >
                    {busy ? texts.saving : texts.save}
                  </Button>
                  <Button
                    icon={X}
                    type="button"
                    onClick={() => onEditValue(null)}
                    variant="link"
                  >
                    {texts.cancel}
                  </Button>
                </form>
              ),
            }
          : {
              key: value.id,
              cells: [
                value.code,
                value.isActive === false
                  ? `${value.valueEs} · ${texts.retired}`
                  : value.valueEs,
                value.valueEn,
                value.sortOrder,
                <span key="actions" className="flex flex-wrap gap-3">
                  <Button
                    icon={Pencil}
                    type="button"
                    aria-label={`${texts.edit}: ${value.valueEs}`}
                    onClick={() => onEditValue(value.id)}
                    variant="link"
                  >
                    {texts.edit}
                  </Button>
                  <ToggleValue
                    texts={texts}
                    value={value}
                    busy={busy}
                    onToggle={() => onToggleValue(value)}
                  />
                </span>,
              ],
            }
      )}
    />
  );
}

/** Retires an active value, or brings a retired one back. */
function ToggleValue({
  texts,
  value,
  busy,
  onToggle,
}: Readonly<{
  texts: Texts;
  value: FacetValue;
  busy: boolean;
  onToggle: () => void;
}>) {
  const retired = value.isActive === false;
  const word = retired ? texts.reactivate : texts.retire;
  return (
    <Button
      icon={retired ? ArchiveRestore : Archive}
      disabled={busy}
      aria-label={`${word}: ${value.valueEs}`}
      onClick={onToggle}
      variant="link"
    >
      {word}
    </Button>
  );
}
