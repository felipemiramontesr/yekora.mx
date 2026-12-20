import { describe, expect, it } from 'vitest';
import { disciplinesOf } from './gridItem';

const MAIN = { discipline: 'montana', disciplineName: 'Montaña' };

describe('disciplinesOf (FC 114 T2.2)', () => {
  it('is the main discipline alone in a snapshot from before the list', () => {
    expect(disciplinesOf(MAIN)).toEqual([{ slug: 'montana', name: 'Montaña' }]);
  });

  it('gives the main one first and none twice, named by its slug when the name is missing', () => {
    expect(
      disciplinesOf({
        ...MAIN,
        disciplines: ['escalada', 'montana', 'surf'],
        disciplineNames: ['Escalada', 'Montaña'],
      })
    ).toEqual([
      { slug: 'montana', name: 'Montaña' },
      { slug: 'escalada', name: 'Escalada' },
      { slug: 'surf', name: 'surf' },
    ]);
    expect(disciplinesOf({ ...MAIN, disciplines: ['surf'] })[1].name).toBe(
      'surf'
    );
  });
});
