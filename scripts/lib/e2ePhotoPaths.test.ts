import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSnapshot } from '@/lib/catalog/snapshot';
import { leadPhotoPaths } from './e2ePhotoPaths';

const snapshot = parseSnapshot(
  JSON.parse(readFileSync('e2e/fixtures/catalog.json', 'utf8'))
);

describe('leadPhotoPaths (FC 118 T1.1)', () => {
  it('names only the 800 px version of the first photo, never its thumbnail or zoom', () => {
    const [first] =
      snapshot.products['es-MX'].find(({ slug }) => slug === 'e2e-arnes-alpino')
        ?.images ?? [];
    expect(first.thumbPath).toBeDefined();
    expect(first.zoomPath).toBeDefined();
    expect(leadPhotoPaths(snapshot, 'e2e-arnes-alpino')).toEqual([first.path]);
  });

  it('names nothing for a product that is not in the catalog', () => {
    expect(leadPhotoPaths(snapshot, 'no-existe')).toEqual([]);
  });
});
