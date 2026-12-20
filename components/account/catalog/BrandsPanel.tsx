'use client';

import { Archive, ArchiveRestore, Pencil, Plus, Save, X } from 'lucide-react';
import {
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import {
  type Brand,
  createBrand,
  listBrands,
  updateBrand,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import {
  type NoticeAction,
  type NoticeState,
  NoticeSlot,
} from '../../ui/ActionNotice';
import { DataTable, EmptyList, useLocalSearch } from '../../ui/DataTable';
import { TextField } from '../../ui/TextField';
import { type CatalogTexts, catalogFailureText } from './catalogTexts';
import { textOf } from './formHelpers';
import { Button } from '../../ui/Button';

/** An empty website field is "no website". */
const websiteOf = (data: FormData) => textOf(data, 'website') || null;

/**
 * Brands of the catalog (FC 029 F2b, F3): every brand, active or retired, a form to create one
 * and, per brand, editing its name and website and retiring or reactivating it. The slug is
 * fixed once created, because published pages may name it.
 *
 * @param texts - `account.catalog` texts.
 * @param onCatalogSaved - Called after each change the API saved, so the bar counts it (FC 116).
 * @param publishAction - «Publicar ahora», offered in the notice of a save.
 */
export function BrandsPanel({
  texts,
  onCatalogSaved,
  publishAction,
}: Readonly<{
  texts: CatalogTexts;
  onCatalogSaved: () => void;
  publishAction?: NoticeAction;
}>) {
  const t = texts.brands;
  const base = useId();
  const [brands, setBrands] = useState<Brand[] | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await listBrands();
    if (result.ok) setBrands(result.data);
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
   * Runs one write on the brand of that name: says so while it runs, then reloads the list and
   * says how it went, naming the brand (FC 100 F2).
   */
  async function run(
    write: () => ReturnType<typeof createBrand>,
    name: string,
    done: string
  ) {
    const named = { name };
    setBusy(true);
    setNote({ tone: 'pending', text: fill(t.savingNotice, named) });
    const result = await write();
    setBusy(false);
    if (!result.ok) {
      setNote({
        tone: 'error',
        text: catalogFailureText(texts, result.reason),
      });
      return false;
    }
    setNote({ tone: 'success', text: fill(done, named) });
    onCatalogSaved();
    setEditing(null);
    await load();
    return true;
  }

  async function create(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const created = await run(
      () =>
        createBrand({
          slug: textOf(data, 'slug'),
          name: textOf(data, 'name'),
          website: websiteOf(data),
        }),
      textOf(data, 'name'),
      t.created
    );
    if (created) form.reset();
  }

  async function save(event: SubmitEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await run(
      () =>
        updateBrand(id, {
          name: textOf(data, 'name'),
          website: websiteOf(data),
        }),
      textOf(data, 'name'),
      t.saved
    );
  }

  return (
    <section className="flex flex-col gap-6">
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
        action={publishAction}
      />
      {brands === null ? (
        <output className="block">{texts.loading}</output>
      ) : (
        <BrandTable
          texts={texts}
          brands={brands}
          editing={editing}
          busy={busy}
          onEdit={setEditing}
          onSave={save}
          onToggle={(brand) =>
            void run(
              () => updateBrand(brand.id, { isActive: !brand.isActive }),
              brand.name,
              brand.isActive ? t.retiredDone : t.reactivatedDone
            )
          }
        />
      )}
      <form
        onSubmit={(event) => void create(event)}
        className="flex max-w-xl flex-col gap-3"
      >
        <h2 className="text-lg font-semibold">{t.new}</h2>
        <TextField
          id={`${base}-name`}
          label={t.name}
          {...t.fields.name}
          exampleLabel={texts.exampleLabel}
          input={{ name: 'name', required: true, maxLength: 150 }}
        />
        <TextField
          id={`${base}-slug`}
          label={t.slug}
          {...t.fields.slug}
          exampleLabel={texts.exampleLabel}
          input={{
            name: 'slug',
            required: true,
            maxLength: 100,
            pattern: '[a-z0-9]+(-[a-z0-9]+)*',
          }}
        />
        <TextField
          id={`${base}-website`}
          label={t.website}
          {...t.fields.website}
          exampleLabel={texts.exampleLabel}
          input={{ name: 'website', type: 'url', maxLength: 255 }}
        />
        <Button
          icon={Plus}
          type="submit"
          disabled={busy}
          variant="primary"
          className="self-start"
        >
          {busy ? t.creating : t.create}
        </Button>
      </form>
    </section>
  );
}

/** The table of brands, with one row in edit mode at most. */
function BrandTable({
  texts,
  brands,
  editing,
  busy,
  onEdit,
  onSave,
  onToggle,
}: Readonly<{
  texts: CatalogTexts;
  brands: Brand[];
  editing: number | null;
  busy: boolean;
  onEdit: (id: number | null) => void;
  onSave: (event: SubmitEvent<HTMLFormElement>, id: number) => Promise<void>;
  onToggle: (brand: Brand) => void;
}>) {
  const t = texts.brands;
  const base = useId();
  const search = useLocalSearch(t.search);
  if (brands.length === 0)
    return (
      <EmptyList>
        <p>{t.empty}</p>
      </EmptyList>
    );
  return (
    <DataTable
      caption={t.caption}
      search={search}
      rowHeader
      columns={[t.name, t.slug, t.website, t.status, t.actions]}
      rows={brands.map((brand) =>
        editing === brand.id
          ? {
              key: brand.id,
              span: (
                <form
                  onSubmit={(event) => void onSave(event, brand.id)}
                  className="flex flex-wrap items-end gap-3 py-2"
                >
                  <TextField
                    id={`${base}-edit-name`}
                    label={t.name}
                    {...t.fields.name}
                    exampleLabel={texts.exampleLabel}
                    input={{
                      name: 'name',
                      required: true,
                      maxLength: 150,
                      defaultValue: brand.name,
                    }}
                  />
                  <TextField
                    id={`${base}-edit-website`}
                    label={t.website}
                    {...t.fields.website}
                    exampleLabel={texts.exampleLabel}
                    input={{
                      name: 'website',
                      type: 'url',
                      maxLength: 255,
                      defaultValue: brand.website ?? '',
                    }}
                  />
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
                    type="button"
                    onClick={() => onEdit(null)}
                    variant="link"
                  >
                    {t.cancel}
                  </Button>
                </form>
              ),
            }
          : {
              key: brand.id,
              cells: [
                brand.name,
                brand.slug,
                brand.website ?? '—',
                brand.isActive ? t.active : t.retired,
                <span key="actions" className="flex gap-3">
                  <Button
                    icon={Pencil}
                    type="button"
                    onClick={() => onEdit(brand.id)}
                    variant="link"
                  >
                    {t.edit}
                  </Button>
                  <Button
                    icon={brand.isActive ? Archive : ArchiveRestore}
                    type="button"
                    disabled={busy}
                    onClick={() => onToggle(brand)}
                    variant="link"
                  >
                    {brand.isActive ? t.retire : t.reactivate}
                  </Button>
                </span>,
              ],
            }
      )}
    />
  );
}
