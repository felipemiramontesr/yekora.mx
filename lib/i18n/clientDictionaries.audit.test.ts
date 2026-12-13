/**
 * FC 103 F2 · T1.3, the static anti-drift audit of the dictionaries. `app/i18n.ts` holds every text
 * of the site in both languages (about 400 KB of JSON); a browser that reaches it parses all of it
 * on every page, the long task that broke the TBT budget in CI. So no module the browser loads may
 * import a value from it: starting at every `'use client'` file, this suite follows each import
 * that is not type-only and fails on the first path that arrives at `app/i18n.ts`. Client code
 * takes the language set from lib/i18n/localeSet.ts and its texts as props from the server.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const DICTIONARIES = 'app/i18n.ts';

/** A path relative to the repository, with forward slashes. */
const repoPath = (path: string) => relative(root, path).split(sep).join('/');

/** Every production source file under a folder (tests excluded). */
function sources(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !name.includes('.test.') ? [path] : [];
  });
}

/** The file an import names, or null for a package, a JSON file or anything outside the repo. */
function resolve(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith('@/')) base = join(root, specifier.slice(2));
  else if (specifier.startsWith('.')) base = join(dirname(from), specifier);
  else return null;
  const found = [
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ].find((path) => existsSync(path));
  return found ?? null;
}

/** Whether a declaration loads its module at run time (anything but a type-only import). */
function loadsAtRunTime(
  statement: ts.ImportDeclaration | ts.ExportDeclaration
): boolean {
  if (ts.isExportDeclaration(statement)) {
    if (statement.isTypeOnly) return false;
    const clause = statement.exportClause;
    return !(
      clause !== undefined &&
      ts.isNamedExports(clause) &&
      clause.elements.every((element) => element.isTypeOnly)
    );
  }
  const clause = statement.importClause;
  if (clause === undefined) return true;
  if (clause.isTypeOnly) return false;
  if (clause.name !== undefined) return true;
  const bindings = clause.namedBindings;
  return !(
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

/**
 * The modules a file loads at run time: every `import … from` and `export … from` that is not
 * type-only (`import type`, or braces holding nothing but `type` names), read by the TypeScript
 * parser.
 */
function runtimeImports(path: string): string[] {
  const known = parsed.get(path);
  if (known !== undefined) return known;
  const found = readImports(path);
  parsed.set(path, found);
  return found;
}

/** What each file loads, parsed once: many client files share the same modules. */
const parsed = new Map<string, string[]>();

/** {@link runtimeImports}, read from the file. */
function readImports(path: string): string[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest
  );
  return source.statements.flatMap((statement) => {
    if (!(
      ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
    ))
      return [];
    const specifier = statement.moduleSpecifier;
    if (specifier === undefined || !ts.isStringLiteral(specifier)) return [];
    if (!loadsAtRunTime(statement)) return [];
    const file = resolve(path, specifier.text);
    return file === null ? [] : [file];
  });
}

/** The first chain of imports from a client file to the dictionaries, or null when none. */
function pathToDictionaries(start: string): string[] | null {
  const seen = new Set<string>([start]);
  const queue: string[][] = [[start]];
  for (const chain of queue) {
    const current = chain.at(-1) as string;
    if (repoPath(current) === DICTIONARIES) return chain.map(repoPath);
    for (const next of runtimeImports(current)) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push([...chain, next]);
    }
  }
  return null;
}

const clientFiles = ['app', 'components', 'lib']
  .flatMap((folder) => sources(join(root, folder)))
  .filter((path) => /^\s*['"]use client['"]/.test(readFileSync(path, 'utf8')));

describe('no dictionary in the browser (FC 103 F2 · T1.3)', () => {
  it('finds the client files to audit', () => {
    expect(clientFiles.length).toBeGreaterThan(80);
  });

  it('no module a client file loads reaches app/i18n.ts', () => {
    const leaks = clientFiles
      .map(pathToDictionaries)
      .filter((chain) => chain !== null)
      .map((chain) => chain.join(' → '));
    expect(leaks).toEqual([]);
  });

  it('sees a value import, and lets a type-only one through', () => {
    const header = join(root, 'components/Header.tsx');
    expect(runtimeImports(header).map(repoPath)).toContain(
      'lib/i18n/localeSet.ts'
    );
    expect(runtimeImports(header).map(repoPath)).not.toContain(DICTIONARIES);
    expect(pathToDictionaries(join(root, 'components/PageTrail.tsx'))).toEqual([
      'components/PageTrail.tsx',
      DICTIONARIES,
    ]);
  });
});
