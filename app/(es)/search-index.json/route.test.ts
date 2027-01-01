import { describe, expect, it } from 'vitest';
import { GET as english } from '../../(en)/en/search-index.json/route';
import { GET as spanish } from './route';

describe('product search index (FC 047 T0.2)', () => {
  it('serves a list of name, slug, disciplines and brand per language, the SKU and the family of a variant (FC 148), and nothing else (FC 120)', async () => {
    for (const get of [spanish, english]) {
      const entries = (await get().json()) as Record<string, unknown>[];
      expect(Array.isArray(entries)).toBe(true);
      for (const entry of entries) {
        expect(Object.keys(entry).sort()).toEqual([
          'brandName',
          'discipline',
          'disciplineName',
          'disciplineNames',
          ...('familySlug' in entry ? ['familyName', 'familySlug'] : []),
          'name',
          ...('familySlug' in entry ? ['sku'] : []),
          'slug',
        ]);
      }
    }
  });
});
