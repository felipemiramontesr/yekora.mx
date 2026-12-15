/**
 * FC 103 T2.3 · the static anti-drift audit of the tables. Every table of the store is a
 * {@link DataTable}; only the legal page keeps a `<table>` of its own, an editorial table that is
 * read as text. A new `<table` in any other component fails this suite until it uses DataTable.
 * FC 105 F1 (T2.2, T2.3): every table fills its section, with no narrow frame around it, and each
 * of the seven whole lists carries its local search box.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The only components that may write `<table`. */
const ALLOWED = new Set([
  'components/ui/DataTable.tsx',
  'components/views/LegalView.tsx',
]);

/** Whether a line opens an element with a narrow width and leaves it open, so what follows sits inside it. */
function opensNarrow(line: string): boolean {
  const tag = line.trim();
  return (
    tag.startsWith('<') &&
    tag.endsWith('>') &&
    !tag.endsWith('/>') &&
    !tag.includes('</') &&
    tag.includes('max-w-')
  );
}

/** Every production TSX under a folder (tests excluded). */
function productionTsx(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return productionTsx(path);
    return name.endsWith('.tsx') && !name.includes('.test.') ? [path] : [];
  });
}

const root = process.cwd();
const files = productionTsx(join(root, 'components')).map((path) =>
  relative(root, path).split(sep).join('/')
);

describe('DataTable anti-drift (FC 103 T2.3)', () => {
  it('finds the components to audit, the two allowed ones among them', () => {
    expect(files.length).toBeGreaterThan(100);
    for (const allowed of ALLOWED) expect(files).toContain(allowed);
  });

  it('no component but DataTable and the legal page draws a <table> of its own', () => {
    const drifting = files.filter(
      (file) =>
        !ALLOWED.has(file) &&
        readFileSync(join(root, file), 'utf8').includes('<table')
    );
    expect(drifting).toEqual([]);
  });

  it.each([
    'components/account/AccountMatrixPanel.tsx',
    'components/account/AccountOperationsConsole.tsx',
    'components/account/AccountOrders.tsx',
    'components/account/AccountRolesPanel.tsx',
    'components/account/AccountUsersConsole.tsx',
    'components/account/consoleParts.tsx',
    'components/account/ShippingAdminConsole.tsx',
    'components/account/catalog/BrandsPanel.tsx',
    'components/account/catalog/FacetsPanel.tsx',
    'components/account/catalog/ProductsPanel.tsx',
  ])('%s shows its rows through DataTable', (file) => {
    const text = readFileSync(join(root, file), 'utf8');
    expect(text).not.toContain('<table');
    if (file.endsWith('consoleParts.tsx')) {
      // Its RecordTable is gone: the consoles it served render DataTable themselves.
      expect(text).not.toContain('RecordTable');
    } else {
      expect(text).toContain('<DataTable');
    }
  });

  it('the matrix of permissions keeps its grid in a named region', () => {
    const text = readFileSync(
      join(root, 'components/account/AccountMatrixPanel.tsx'),
      'utf8'
    );
    expect(text).toContain('responsive="matrix"');
    expect(text).toContain('regionLabel=');
  });

  it('the headings of every table are petroleo with marfil words', () => {
    const text = readFileSync(
      join(root, 'components/ui/DataTable.tsx'),
      'utf8'
    );
    expect(text).toContain('bg-petroleo text-marfil');
    expect(text).toContain("PIN_HEADER = 'sticky left-0 z-20 bg-petroleo'");
  });

  it('no table sits in a narrow frame: it fills its section (FC 105 F1)', () => {
    const narrow = files.filter((file) => {
      const lines = readFileSync(join(root, file), 'utf8').split('\n');
      return lines.some(
        (line, index) =>
          line.includes('<DataTable') && opensNarrow(lines[index - 1] ?? '')
      );
    });
    expect(narrow).toEqual([]);
  });

  it.each([
    'components/account/AccountMatrixPanel.tsx',
    'components/account/AccountOperationsConsole.tsx',
    'components/account/AccountRolesPanel.tsx',
    'components/account/AccountUsersConsole.tsx',
    'components/account/ShippingAdminConsole.tsx',
    'components/account/catalog/BrandsPanel.tsx',
    'components/account/catalog/FacetsPanel.tsx',
  ])('%s searches its whole list in the browser (FC 105 F1)', (file) => {
    const text = readFileSync(join(root, file), 'utf8');
    expect(text).toContain('useLocalSearch(');
    expect(text).toContain('search={search}');
  });

  it.each([
    ['        <div className="max-w-xl">', true],
    ['        <p className="max-w-2xl text-sm">{texts.ratesIntro}</p>', false],
    ['      <section className="flex flex-col gap-4">', false],
  ])('tells a narrow frame from a line of text: %s', (line, narrow) => {
    expect(opensNarrow(line)).toBe(narrow);
  });
});
