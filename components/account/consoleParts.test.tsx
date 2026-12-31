// @vitest-environment jsdom
/**
 * FC 146 T2.4 evidence: the tabs every console shares work with the keyboard as WAI-ARIA asks, and
 * the big size with icons is something a console asks for, so the others look as before.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Lock } from 'lucide-react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConsoleTabs } from './consoleParts';

const PLAIN = [
  ['one', 'Uno'],
  ['two', 'Dos'],
  ['three', 'Tres'],
] as const;

function Tabs({ big = false }: Readonly<{ big?: boolean }>) {
  const [open, setOpen] = useState<'one' | 'two' | 'three'>('one');
  return (
    <ConsoleTabs
      label="Partes"
      prefix="t"
      tabs={big ? [['one', 'Uno', Lock], PLAIN[1], PLAIN[2]] : PLAIN}
      open={open}
      onOpen={setOpen}
      {...(big ? { size: 'lg' as const } : {})}
    >
      {open}
    </ConsoleTabs>
  );
}

const tab = (name: string) => screen.getByRole('tab', { name });
const press = (key: string, extra = {}) =>
  fireEvent.keyDown(document.activeElement as Element, { key, ...extra });
const isOpen = (name: string) => {
  expect(document.activeElement).toBe(tab(name));
  expect(tab(name).getAttribute('aria-selected')).toBe('true');
  expect(tab(name).tabIndex).toBe(0);
  expect(
    screen.getAllByRole('tab').filter((each) => each.tabIndex === 0)
  ).toHaveLength(1);
};

afterEach(cleanup);

describe('the tabs of the consoles (FC 146 T2.4)', () => {
  it('moves and opens with the arrows, Home and End, going around the ends', () => {
    render(<Tabs />);
    tab('Uno').focus();
    press('ArrowRight');
    isOpen('Dos');
    press('End');
    isOpen('Tres');
    press('ArrowRight');
    isOpen('Uno');
    press('ArrowLeft');
    isOpen('Tres');
    press('ArrowLeft');
    isOpen('Dos');
    press('Home');
    isOpen('Uno');
    expect(screen.getByRole('tabpanel').textContent).toBe('one');
  });

  it('leaves other keys, and the shortcuts of the browser, alone', () => {
    render(<Tabs />);
    tab('Uno').focus();
    expect(press('a')).toBe(true);
    for (const held of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }])
      expect(press('ArrowRight', held)).toBe(true);
    isOpen('Uno');
  });

  it('grows and takes icons only when asked', () => {
    const { container } = render(<Tabs />);
    expect(tab('Uno').className).toContain('px-4');
    expect(container.querySelector('svg')).toBeNull();
    cleanup();
    render(<Tabs big />);
    expect(tab('Uno').className).toContain('flex-1');
    expect(tab('Uno').querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(tab('Dos').querySelector('svg')).toBeNull();
  });
});
