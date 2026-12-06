import { describe, expect, it } from 'vitest';
import { loadSnapshot } from '@/lib/catalog/snapshot';
import { catalogFingerprint } from '@/lib/seo/catalogFreshness';
import { dynamic, GET } from './route';

describe('/catalog-hash.json (FC 091 T1.3)', () => {
  it('is written once by the static export with the fingerprint of the Spanish catalog', async () => {
    expect(dynamic).toBe('force-static');
    expect(await GET().json()).toEqual(
      catalogFingerprint(loadSnapshot().products['es-MX'])
    );
  });
});
