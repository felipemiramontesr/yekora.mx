import { describe, expect, it } from 'vitest';
import {
  type CatalogRefusal,
  type Change,
  createBrand,
  createFacetGroup,
  createFacetValue,
  createProductType,
  listBrands,
  listFacets,
  listProductTypes,
  lockGroups,
  updateBrand,
  updateFacetGroup,
  updateFacetValue,
  updateProductType,
} from './catalogAdmin';
import type { Db } from './db';

/** Db port that answers each statement from a queue and records what it received. */
function scriptedDb(...answers: unknown[][]) {
  const calls: { sql: string; params: readonly unknown[] }[] = [];
  const db: Db = {
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      calls.push({ sql, params });
      return (answers.shift() ?? []) as Row[];
    },
    ping: async () => undefined,
    close: async () => undefined,
  };
  return { db, calls };
}

const brandRow = {
  id: 3,
  slug: 'cumbre',
  name: 'Cumbre',
  website: null,
  is_active: 1,
};
const brand = {
  id: 3,
  slug: 'cumbre',
  name: 'Cumbre',
  website: null,
  isActive: true,
};

const groupRow = (overrides: Record<string, unknown> = {}) => ({
  id: 2,
  code: 'material',
  name_es: 'Material',
  name_en: 'Material',
  is_required: 0,
  is_ordered: 0,
  is_filterable: 1,
  show_on_landing: 0,
  is_active: 1,
  sort_order: 5,
  role: 'descriptive',
  requires_document: 0,
  ...overrides,
});
const valueRow = {
  id: 9,
  group_id: 2,
  code: 'nylon',
  value_es: 'Nailon',
  value_en: 'Nylon',
  sort_order: 1,
  is_active: 1,
};
const value = {
  id: 9,
  code: 'nylon',
  valueEs: 'Nailon',
  valueEn: 'Nylon',
  sortOrder: 1,
  isActive: true,
};
/** The change of a write, or the test fails with its refusal. */
function changed<T>(change: Change<T> | CatalogRefusal): Change<T> {
  if (typeof change === 'string') throw new Error(change);
  return change;
}

describe('brands (FC 029 F2b)', () => {
  it('lists every brand, active or not', async () => {
    const { db, calls } = scriptedDb([
      brandRow,
      { ...brandRow, id: 4, is_active: 0 },
    ]);
    const brands = await listBrands(db);
    expect(brands.map((b) => b.isActive)).toEqual([true, false]);
    expect(calls[0].sql).not.toContain('WHERE');
  });

  it('creates a brand and answers it as stored', async () => {
    const { db, calls } = scriptedDb([], [brandRow]);
    await expect(
      createBrand(db, { slug: 'cumbre', name: 'Cumbre', website: null })
    ).resolves.toEqual({ before: null, after: brand });
    expect(calls[0].params).toEqual(['cumbre', 'Cumbre', null]);
  });

  it('retires a brand with is_active = 0, never a DELETE (T2.3c)', async () => {
    const { db, calls } = scriptedDb([brandRow]);
    await expect(updateBrand(db, 3, { isActive: false })).resolves.toEqual({
      before: brand,
      after: { ...brand, isActive: false },
    });
    expect(calls[0].sql).toContain('FOR UPDATE');
    expect(calls[1].sql).toMatch(/^UPDATE brands SET/);
    expect(calls[1].params).toEqual(['Cumbre', null, 0, 3]);
  });

  it('keeps an active brand active when only renamed', async () => {
    const { db, calls } = scriptedDb([brandRow]);
    await updateBrand(db, 3, { name: 'Cumbre MX' });
    expect(calls[1].params).toEqual(['Cumbre MX', null, 1, 3]);
  });

  it('names an unknown brand CAT_NOT_FOUND and writes nothing', async () => {
    const { db, calls } = scriptedDb([]);
    await expect(updateBrand(db, 99, { name: 'X' })).resolves.toBe(
      'CAT_NOT_FOUND'
    );
    expect(calls).toHaveLength(1);
  });
});

describe('product properties (FC 029 F2b; FC 048: no group is locked)', () => {
  it('lists every group with its own values', async () => {
    const { db } = scriptedDb(
      [groupRow(), groupRow({ id: 1, code: 'color' })],
      [valueRow, { ...valueRow, id: 10, group_id: 1, code: 'rojo' }],
      [{ group_id: '1', products: '4' }]
    );
    const groups = await listFacets(db);
    expect(groups[0]).toMatchObject({
      code: 'material',
      isFilterable: true,
      values: [value],
    });
    expect(groups[0]).not.toHaveProperty('isSystem');
    expect(groups[1].values.map((v) => v.code)).toEqual(['rojo']);
    // FC 147 P6: how many would stop showing it if it needed a document.
    expect(groups.map((g) => g.undocumentedProductCount)).toEqual([0, 4]);
  });

  it('creates a group with its flags as 0 or 1, and names no system flag', async () => {
    const { db, calls } = scriptedDb([], [groupRow()]);
    const answer = await createFacetGroup(db, {
      code: 'material',
      nameEs: 'Material',
      nameEn: 'Material',
      isRequired: true,
      isOrdered: false,
      isFilterable: true,
      showOnLanding: false,
      sortOrder: 5,
      role: 'descriptive',
      requiresDocument: true,
    });
    const change = changed(answer);
    expect(change.before).toBeNull();
    expect(change.after).toMatchObject({ code: 'material' });
    expect(calls[0].sql).not.toContain('is_system');
    const inverted = scriptedDb([], [groupRow()]);
    await createFacetGroup(inverted.db, {
      code: 'peso',
      nameEs: 'Peso',
      nameEn: 'Weight',
      isRequired: false,
      isOrdered: true,
      isFilterable: false,
      showOnLanding: true,
      sortOrder: 0,
      role: 'variant_axis',
      requiresDocument: false,
    });
    expect(inverted.calls[0].params.slice(8)).toEqual(['variant_axis', 0]);
    expect(inverted.calls[0].params.slice(3, 7)).toEqual([0, 1, 0, 1]);
    expect(calls[0].params).toEqual([
      'material',
      'Material',
      'Material',
      1,
      0,
      1,
      0,
      5,
      'descriptive',
      1,
    ]);
  });

  it('retires an ordinary group with is_active = 0 (T2.3c)', async () => {
    const { db, calls } = scriptedDb([
      groupRow({ is_ordered: 1, show_on_landing: 1, is_required: 1 }),
    ]);
    const change = await updateFacetGroup(db, 2, { isActive: false });
    expect(change).toMatchObject({ after: { isActive: false } });
    expect(calls[1].params).toEqual([
      'Material',
      'Material',
      1,
      1,
      1,
      1,
      0,
      5,
      'descriptive',
      0,
      2,
    ]);
  });

  it('retires and renames any group: none is locked', async () => {
    const color = groupRow({ id: 1, code: 'color', is_filterable: 0 });
    const retired = scriptedDb([color]);
    await expect(
      updateFacetGroup(retired.db, 1, { isActive: false })
    ).resolves.toMatchObject({ after: { isActive: false } });
    const renamed = scriptedDb([color]);
    await expect(
      updateFacetGroup(renamed.db, 1, { nameEn: 'Colour' })
    ).resolves.toMatchObject({ after: { nameEn: 'Colour', isActive: true } });
  });

  it('names an unknown group CAT_NOT_FOUND', async () => {
    await expect(
      updateFacetGroup(scriptedDb([]).db, 99, { sortOrder: 1 })
    ).resolves.toBe('CAT_NOT_FOUND');
  });

  it('adds a value to a group, and names an unknown group CAT_NOT_FOUND', async () => {
    const added = scriptedDb([groupRow()], [], [valueRow]);
    await expect(
      createFacetValue(added.db, 2, {
        code: 'nylon',
        valueEs: 'Nailon',
        valueEn: 'Nylon',
        sortOrder: 1,
      })
    ).resolves.toEqual({ before: null, after: value });
    expect(added.calls[1].params).toEqual([2, 'nylon', 'Nailon', 'Nylon', 1]);
    const input = { code: 'x', valueEs: 'X', valueEn: 'X', sortOrder: 0 };
    await expect(createFacetValue(scriptedDb([]).db, 99, input)).resolves.toBe(
      'CAT_NOT_FOUND'
    );
  });

  it('relabels a value of any group, and names an unknown value CAT_NOT_FOUND', async () => {
    const edited = scriptedDb([{ group_id: 2 }], [groupRow()], [valueRow]);
    await expect(
      updateFacetValue(edited.db, 9, { valueEn: 'Nylon 6' })
    ).resolves.toEqual({
      before: value,
      after: { ...value, valueEn: 'Nylon 6' },
    });
    expect(edited.calls[3].params).toEqual(['Nailon', 'Nylon 6', 1, 1, 9]);
    await expect(
      updateFacetValue(scriptedDb([]).db, 9, { sortOrder: 2 })
    ).resolves.toBe('CAT_NOT_FOUND');
  });
});

describe('the role and the document of a property (FC 147 T1.3)', () => {
  const axis = (overrides: Record<string, unknown> = {}) =>
    groupRow({ role: 'variant_axis', ...overrides });
  const written = (calls: { sql: string }[]) =>
    calls.some(({ sql }) => /^(UPDATE|INSERT)/.test(sql));

  it('refuses a new axis that needs a document, writing nothing', async () => {
    const { db, calls } = scriptedDb();
    await expect(
      createFacetGroup(db, {
        code: 'talla',
        nameEs: 'Talla',
        nameEn: 'Size',
        isRequired: false,
        isOrdered: true,
        isFilterable: true,
        showOnLanding: false,
        sortOrder: 0,
        role: 'variant_axis',
        requiresDocument: true,
      })
    ).resolves.toBe('CAT_DOC_GROUP_CANNOT_BE_VARIANT');
    expect(calls).toEqual([]);
  });

  it('becomes an axis while no product has two active values, and says how many do', async () => {
    const free = scriptedDb([groupRow()], []);
    await expect(
      updateFacetGroup(free.db, 2, { role: 'variant_axis' })
    ).resolves.toMatchObject({ after: { role: 'variant_axis' } });
    expect(free.calls[1].params).toEqual([2, null]);
    expect(free.calls[1].sql).toContain('LOCK IN SHARE MODE');
    const taken = scriptedDb(
      [groupRow()],
      [{ product_id: 7 }, { product_id: 8 }]
    );
    await expect(
      updateFacetGroup(taken.db, 2, { role: 'variant_axis' })
    ).resolves.toEqual({
      refusal: 'CAT_FACET_GROUP_MULTI_VALUE',
      productCount: 2,
    });
    expect(written(taken.calls)).toBe(false);
  });

  it('keeps its role and is not retired while a family has it as an axis (FC 148 B2)', async () => {
    for (const patch of [
      { role: 'descriptive' as const },
      { isActive: false },
    ]) {
      const { db, calls } = scriptedDb([axis()], [{ family_id: 1 }]);
      await expect(updateFacetGroup(db, 2, patch)).resolves.toBe(
        'CAT_FACET_GROUP_IN_FAMILY_AXIS'
      );
      expect(calls[1].sql).toContain('LOCK IN SHARE MODE');
      expect(written(calls)).toBe(false);
    }
  });

  it('keeps a value that tells active variants apart, and says how many (FC 148 D3)', async () => {
    const { db, calls } = scriptedDb(
      [{ group_id: 2 }],
      [axis()],
      [valueRow],
      [{ id: 7 }, { id: 8 }]
    );
    await expect(updateFacetValue(db, 9, { isActive: false })).resolves.toEqual(
      {
        refusal: 'CAT_FACET_VALUE_IN_FAMILY_AXIS',
        productCount: 2,
      }
    );
    expect(calls[3].params).toEqual([9, 2]);
    expect(written(calls)).toBe(false);
  });

  it('needs a document while no type requires it, and never as an axis', async () => {
    const free = scriptedDb([groupRow()], []);
    await expect(
      updateFacetGroup(free.db, 2, { requiresDocument: true })
    ).resolves.toMatchObject({ after: { requiresDocument: true } });
    const required = scriptedDb([groupRow()], [{ product_type_id: 1 }]);
    await expect(
      updateFacetGroup(required.db, 2, { requiresDocument: true })
    ).resolves.toBe('CAT_DOC_GROUP_CANNOT_BE_REQUIRED');
    const both = scriptedDb([axis()], [], []);
    await expect(
      updateFacetGroup(both.db, 2, { requiresDocument: true })
    ).resolves.toBe('CAT_DOC_GROUP_CANNOT_BE_VARIANT');
    expect(written([...required.calls, ...both.calls])).toBe(false);
  });

  it('retires a value, and brings one of an axis back only while no product ends up with two (P1)', async () => {
    const gone = { ...valueRow, is_active: 0 };
    const retired = scriptedDb([{ group_id: 2 }], [axis()], [valueRow]);
    await expect(
      updateFacetValue(retired.db, 9, { isActive: false })
    ).resolves.toMatchObject({ after: { isActive: false } });
    // No active variant of a family is told apart by it (FC 148 D3).
    expect(retired.calls[3].params).toEqual([9, 2]);
    expect(retired.calls[4].params).toEqual(['Nailon', 'Nylon', 1, 0, 9]);
    const back = scriptedDb([{ group_id: 2 }], [axis()], [gone], []);
    await expect(
      updateFacetValue(back.db, 9, { isActive: true })
    ).resolves.toMatchObject({ after: { isActive: true } });
    // The value about to come back counts as active.
    expect(back.calls[3].params).toEqual([2, 9]);
    const taken = scriptedDb([{ group_id: 2 }], [axis()], [gone], [{}]);
    await expect(
      updateFacetValue(taken.db, 9, { isActive: true })
    ).resolves.toEqual({
      refusal: 'CAT_FACET_GROUP_MULTI_VALUE',
      productCount: 1,
    });
    expect(written(taken.calls)).toBe(false);
  });

  it('locks each property once, in ascending order of id, and leaves out an unknown one (P2)', async () => {
    const { db, calls } = scriptedDb(
      [groupRow({ id: 2 })],
      [],
      [groupRow({ id: 10 })]
    );
    const groups = await lockGroups(db, [10, 2, 9, 2]);
    expect(calls.map((call) => call.params[0])).toEqual([2, 9, 10]);
    expect([...groups.keys()]).toEqual([2, 10]);
  });
});

describe('product types (FC 147 T1.1)', () => {
  const typeRow = {
    id: 1,
    slug: 'calzado',
    name_es: 'Calzado',
    name_en: 'Footwear',
    sort_order: 0,
    is_active: 1,
  };
  const link = (group_id: number, is_required = 0) => ({
    product_type_id: 1,
    group_id,
    is_required,
    sort_order: 0,
  });
  const asks = (groupId: number, isRequired = false) => ({
    groupId,
    isRequired,
    sortOrder: 0,
  });
  const input = {
    slug: 'calzado',
    nameEs: 'Calzado',
    nameEn: 'Footwear',
    sortOrder: 0,
  };

  it('lists every type, active or not, each with its own properties', async () => {
    const { db } = scriptedDb(
      [typeRow, { ...typeRow, id: 2, is_active: 0 }],
      [link(2, 1), { ...link(3), product_type_id: 2 }]
    );
    await expect(listProductTypes(db)).resolves.toEqual([
      { id: 1, ...input, isActive: true, facetGroups: [asks(2, true)] },
      { id: 2, ...input, isActive: false, facetGroups: [asks(3)] },
    ]);
  });

  it('creates one with its properties, once they are locked', async () => {
    const { db, calls } = scriptedDb(
      [groupRow()],
      [],
      [typeRow],
      [],
      [link(2, 1)]
    );
    await expect(
      createProductType(db, { ...input, facetGroups: [asks(2, true)] })
    ).resolves.toEqual({
      before: null,
      after: { id: 1, ...input, isActive: true, facetGroups: [asks(2, true)] },
    });
    expect(calls[0].sql).toContain('FOR UPDATE');
    expect(calls[3].params).toEqual([1, 2, 1, 0]);
  });

  it.each([
    ['an unknown property', [], false, 'CAT_REFERENCE_INVALID'],
    [
      'a retired property',
      [groupRow({ is_active: 0 })],
      false,
      'CAT_REFERENCE_INVALID',
    ],
    [
      'one that needs a document as required',
      [groupRow({ requires_document: 1 })],
      true,
      'CAT_DOC_GROUP_CANNOT_BE_REQUIRED',
    ],
  ])('refuses %s and writes nothing', async (_case, rows, required, code) => {
    const { db, calls } = scriptedDb(rows);
    await expect(
      createProductType(db, { ...input, facetGroups: [asks(2, required)] })
    ).resolves.toBe(code);
    expect(calls).toHaveLength(1);
  });

  it('renames or retires one without touching its properties', async () => {
    const { db, calls } = scriptedDb([typeRow], [link(2)]);
    await expect(
      updateProductType(db, 1, { isActive: false })
    ).resolves.toMatchObject({
      before: { isActive: true },
      after: { isActive: false, facetGroups: [asks(2)] },
    });
    expect(calls).toHaveLength(3);
    expect(calls[2].params).toEqual(['Calzado', 'Footwear', 0, 0, 1]);
  });

  it('replaces its properties, and keeps a retired one it already had', async () => {
    const { db, calls } = scriptedDb(
      [groupRow({ is_active: 0 })],
      [groupRow({ id: 3 })],
      [typeRow],
      [link(2)],
      [],
      [],
      [],
      [],
      [link(3, 1), link(2)]
    );
    await expect(
      updateProductType(db, 1, { facetGroups: [asks(3, true), asks(2)] })
    ).resolves.toMatchObject({
      before: { facetGroups: [asks(2)] },
      after: { facetGroups: [asks(3, true), asks(2)] },
    });
    expect(calls.slice(5, 8).map((call) => call.params)).toEqual([
      [1],
      [1, 3, 1, 0],
      [1, 2, 0, 0],
    ]);
  });

  it('refuses a retired one it had as required with a document, and names an unknown type', async () => {
    const { db } = scriptedDb(
      [groupRow({ is_active: 0, requires_document: 1 })],
      [typeRow],
      [link(2)]
    );
    await expect(
      updateProductType(db, 1, { facetGroups: [asks(2, true)] })
    ).resolves.toBe('CAT_DOC_GROUP_CANNOT_BE_REQUIRED');
    await expect(
      updateProductType(scriptedDb([]).db, 9, { nameEs: 'X' })
    ).resolves.toBe('CAT_NOT_FOUND');
  });
});
