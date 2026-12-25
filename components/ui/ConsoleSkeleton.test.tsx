// @vitest-environment jsdom
/**
 * FC 103 F0 evidence (T2.2): the skeleton of a console that is still arriving, and that all 18
 * consoles of the account area show it. The consoles are counted on the syntax tree of
 * AccountApp.tsx, so a generic call such as `dynamic<Props>(…)` counts like any other.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleSkeleton } from './ConsoleSkeleton';

afterEach(cleanup);

/** The `dynamic(…)` calls of a source, as the TypeScript parser sees them. */
function dynamicCalls(name: string, text: string): ts.CallExpression[] {
  const source = ts.createSourceFile(
    name,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'dynamic'
    ) {
      calls.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

/** The text of a property of the options object of a `dynamic(…)` call. */
function option(call: ts.CallExpression, name: string): string | null {
  const options = call.arguments[1];
  if (options === undefined || !ts.isObjectLiteralExpression(options)) {
    return null;
  }
  const property = options.properties.find(
    (entry) =>
      ts.isPropertyAssignment(entry) &&
      ts.isIdentifier(entry.name) &&
      entry.name.text === name
  );
  return property && ts.isPropertyAssignment(property)
    ? property.initializer.getText()
    : null;
}

describe('ConsoleSkeleton (FC 103 T2.2)', () => {
  it('is a grey shape with no words, hidden from assistive technology, at a steady height', () => {
    const { container } = render(<ConsoleSkeleton />);
    const shape = container.firstElementChild as HTMLElement;
    expect(shape.dataset.consoleSkeleton).toBe('');
    expect(shape.getAttribute('aria-hidden')).toBe('true');
    expect(shape.textContent).toBe('');
    expect(shape.className).toContain('min-h-96');
    for (const bar of Array.from(shape.children)) {
      expect(bar.className).toContain('motion-safe:animate-pulse');
    }
  });

  it('is what each of the 18 consoles of the area shows while its chunk arrives, in the browser only', () => {
    const file = 'components/account/AccountApp.tsx';
    const calls = dynamicCalls(
      file,
      readFileSync(join(process.cwd(), file), 'utf8')
    );
    expect(calls).toHaveLength(18);
    expect(calls.every((call) => call.typeArguments?.length === 1)).toBe(true);
    for (const call of calls) {
      expect(option(call, 'loading')).toBe('() => <ConsoleSkeleton />');
      expect(option(call, 'ssr')).toBe('false');
    }
  });

  it('counts a call by its tree, whatever its spelling', () => {
    const text = 'const a = dynamic<{ a: 1 }>(() => x(), { ssr: false });';
    expect(text).not.toContain('dynamic(');
    expect(dynamicCalls('x.tsx', text)).toHaveLength(1);
  });
});
