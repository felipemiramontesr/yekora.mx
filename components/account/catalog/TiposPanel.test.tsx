// @vitest-environment jsdom
/**
 * FC 147 T2.5 evidence: the panel of product types. An open list: created, edited, retired and
 * brought back; the properties of each one in order, required or not; one that needs a document
 * says why it cannot be required, and a retired one the type had never stops the edit.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import {
  createProductType,
  type FacetGroup,
  listFacets,
  listProductTypes,
  type ProductType,
  updateProductType,
} from '@/lib/api/catalogAdminClient';
import { fill } from '@/lib/catalog/format';
import { TiposPanel } from './TiposPanel';

vi.mock('@/lib/api/catalogAdminClient', () => ({
  listFacets: vi.fn(),
  listProductTypes: vi.fn(),
  createProductType: vi.fn(),
  updateProductType: vi.fn(),
}));

const api = {
  listFacets: vi.mocked(listFacets),
  listTypes: vi.mocked(listProductTypes),
  create: vi.mocked(createProductType),
  update: vi.mocked(updateProductType),
};
const texts = getMessages('es-MX').account.catalog;
const t = texts.types;
const ok = <T,>(data: T) => ({ ok: true as const, data });

const group = (
  id: number,
  nameEs: string,
  more: Partial<FacetGroup> = {}
): FacetGroup => ({
  id,
  code: `g-${id}`,
  nameEs,
  nameEn: nameEs,
  isRequired: false,
  isOrdered: false,
  isFilterable: true,
  showOnLanding: false,
  isActive: true,
  sortOrder: 0,
  values: [],
  ...more,
});
const GROUPS = [
  group(1, 'Talla'),
  group(2, 'Color'),
  group(3, 'Norma', { requiresDocument: true }),
  group(4, 'Horma', { isActive: false }),
];
const ask = (groupId: number, isRequired: boolean, sortOrder: number) => ({
  groupId,
  isRequired,
  sortOrder,
});
const CALZADO: ProductType = {
  id: 7,
  slug: 'calzado',
  nameEs: 'Calzado',
  nameEn: 'Footwear',
  sortOrder: 2,
  isActive: true,
  // The last one names a property the list does not bring.
  facetGroups: [ask(1, true, 0), ask(4, false, 1), ask(99, false, 2)],
};
const CUERDA: ProductType = {
  ...CALZADO,
  id: 8,
  slug: 'cuerda',
  nameEs: 'Cuerda',
  isActive: false,
  facetGroups: [],
};

const onCatalogSaved = vi.fn();
async function open(...types: ProductType[]) {
  api.listTypes.mockResolvedValue(ok(types));
  render(<TiposPanel texts={texts} onCatalogSaved={onCatalogSaved} />);
  return screen.findByRole('form', { name: t.new });
}
const button = (name: string, scope: HTMLElement = document.body) =>
  within(scope).getByRole('button', { name }) as HTMLButtonElement;
const type = (scope: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const rows = (form: HTMLElement) =>
  [...form.querySelectorAll('ol > li')].map(
    (row) => row.querySelector('span')?.textContent
  );
const required = (form: HTMLElement, name: string) =>
  within(form).getByLabelText(fill(t.requiredOf, { name })) as HTMLInputElement;

beforeEach(() => {
  api.listFacets.mockResolvedValue(ok(GROUPS));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('product types (FC 147 T2.5)', () => {
  it('lists every type with what it asks for, in order, and says which is retired', async () => {
    await open(CALZADO, CUERDA);
    const shoe = screen.getByRole('article', { name: 'Calzado' });
    expect(
      within(shoe)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual([`Talla · ${t.required}`, `Horma · ${t.retired}`]);
    const rope = screen.getByRole('article', { name: 'Cuerda' });
    expect(within(rope).getByText(t.retired)).toBeTruthy();
    expect(within(rope).getByText(t.asksNone)).toBeTruthy();
  });

  it('says so when there are none, or when a list fails', async () => {
    await open();
    expect(screen.getByText(t.empty)).toBeTruthy();
    cleanup();
    api.listFacets.mockResolvedValue({ ok: false, reason: 'CAT_FORBIDDEN' });
    render(<TiposPanel texts={texts} onCatalogSaved={onCatalogSaved} />);
    expect(await screen.findByText(texts.errors.CAT_FORBIDDEN)).toBeTruthy();
    expect(screen.getByText(t.loading)).toBeTruthy();
    fireEvent.click(button(texts.dismiss));
    expect(screen.queryByText(texts.errors.CAT_FORBIDDEN)).toBeNull();
  });

  it('creates one with its properties in order, and starts over', async () => {
    api.create.mockResolvedValue(ok(CALZADO));
    const form = await open();
    type(form, t.slug, 'mochila');
    type(form, t.nameEs, ' Mochila ');
    type(form, t.nameEn, 'Backpack');
    // A retired property is not offered to a new type.
    expect(
      screen.queryByRole('button', { name: fill(t.add, { name: 'Horma' }) })
    ).toBeNull();
    for (const name of ['Talla', 'Color', 'Norma'])
      fireEvent.click(button(fill(t.add, { name }), form));
    expect(within(form).getByText(t.noGroups)).toBeTruthy();
    // One that needs a document cannot be required, and says why (T1.1).
    expect(required(form, 'Norma').disabled).toBe(true);
    expect(within(form).getByText(t.documentNote)).toBeTruthy();
    fireEvent.click(required(form, 'Color'));
    expect(button(fill(t.up, { name: 'Talla' }), form).disabled).toBe(true);
    expect(button(fill(t.down, { name: 'Norma' }), form).disabled).toBe(true);
    fireEvent.click(button(fill(t.up, { name: 'Color' }), form));
    fireEvent.click(button(fill(t.down, { name: 'Talla' }), form));
    expect(rows(form)).toEqual(['Color', 'Norma', 'Talla']);
    fireEvent.click(button(fill(t.remove, { name: 'Norma' }), form));
    fireEvent.submit(form);
    expect(
      await screen.findByText(fill(t.created, { name: 'Mochila' }))
    ).toBeTruthy();
    expect(api.create).toHaveBeenCalledWith({
      slug: 'mochila',
      nameEs: 'Mochila',
      nameEn: 'Backpack',
      sortOrder: 0,
      facetGroups: [ask(2, true, 0), ask(1, false, 1)],
    });
    expect(onCatalogSaved).toHaveBeenCalledOnce();
    const fresh = screen.getByRole('form', { name: t.new });
    expect(rows(fresh)).toEqual([]);
    expect(
      (within(fresh).getByLabelText(t.slug) as HTMLInputElement).value
    ).toBe('');
  });

  it('names a refusal and keeps what was typed', async () => {
    api.create.mockResolvedValue({ ok: false, reason: 'CAT_CONFLICT' });
    const form = await open(CALZADO);
    type(form, t.slug, 'calzado');
    fireEvent.submit(form);
    expect(await screen.findByText(texts.errors.CAT_CONFLICT)).toBeTruthy();
    expect(
      (within(form).getByLabelText(t.slug) as HTMLInputElement).value
    ).toBe('calzado');
    expect(onCatalogSaved).not.toHaveBeenCalled();
  });

  it('edits one, keeping the retired property it had, or cancels', async () => {
    api.update.mockResolvedValue(ok(CALZADO));
    await open({ ...CALZADO, facetGroups: CALZADO.facetGroups.slice(0, 2) });
    fireEvent.click(button(`${t.edit}: Calzado`));
    fireEvent.click(button(t.cancel));
    fireEvent.click(button(`${t.edit}: Calzado`));
    const form = screen.getByRole('form', { name: `${t.edit}: Calzado` });
    // Its slug never changes.
    expect(within(form).queryByLabelText(t.slug)).toBeNull();
    expect(rows(form)).toEqual(['Talla', `Horma · ${t.retired}`]);
    type(form, t.nameEs, 'Zapato');
    fireEvent.submit(form);
    expect(
      await screen.findByText(fill(t.saved, { name: 'Zapato' }))
    ).toBeTruthy();
    expect(api.update).toHaveBeenCalledWith(7, {
      nameEs: 'Zapato',
      nameEn: 'Footwear',
      sortOrder: 2,
      facetGroups: [ask(1, true, 0), ask(4, false, 1)],
    });
    expect(
      screen.queryByRole('form', { name: `${t.edit}: Calzado` })
    ).toBeNull();
  });

  it('keeps out of sight a property the list does not bring', async () => {
    await open(CALZADO);
    fireEvent.click(button(`${t.edit}: Calzado`));
    const form = screen.getByRole('form', { name: `${t.edit}: Calzado` });
    expect(rows(form)).toEqual(['Talla', `Horma · ${t.retired}`]);
  });

  it('retires one and brings another back', async () => {
    api.update.mockResolvedValue(ok(CALZADO));
    await open(CALZADO, CUERDA);
    fireEvent.click(button(`${t.retire}: Calzado`));
    expect(
      await screen.findByText(fill(t.retiredDone, { name: 'Calzado' }))
    ).toBeTruthy();
    expect(api.update).toHaveBeenLastCalledWith(7, { isActive: false });
    fireEvent.click(button(`${t.reactivate}: Cuerda`));
    expect(
      await screen.findByText(fill(t.reactivatedDone, { name: 'Cuerda' }))
    ).toBeTruthy();
    expect(api.update).toHaveBeenLastCalledWith(8, { isActive: true });
  });
});
