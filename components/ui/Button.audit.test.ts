/**
 * FC 105 F4 (T2.5) · the static anti-drift audit of the buttons. Every button of the store is a
 * {@link Button}: one shape, one focus ring, five looks, a touch target of 44 px and a name it
 * cannot lose (T1.3). Only a closed set of exactly seven files keeps a `<button` of its own, each
 * for a reason the contract names. A new `<button` in any other component fails this suite until
 * it uses Button; a file of the set that no longer needs its own button fails it too, so the set
 * never keeps an allowance nobody uses.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The only components that may write `<button`, and why (FC 105 F4). */
const ALLOWED: Readonly<Record<string, string>> = {
  'components/ui/Button.tsx': 'the standard button itself',
  'components/CookieBanner.tsx':
    'the cookie notice on petroleo, with the musgo button of FC 055',
  'components/SearchCombobox.tsx':
    'the magnifier joined to the search field of the header',
  'components/DeliveryIndicator.tsx':
    'the trigger of the delivery dialog in the top bar',
  'components/account/PasswordFields.tsx':
    'the eye placed inside the password field',
  'components/account/consoleParts.tsx':
    'the shared tab bar (ConsoleTabs) of role="tab"',
  'components/catalog/EngagementButton.tsx':
    'the aria-pressed switch of FC 093',
};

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
const source = (file: string) => readFileSync(join(root, file), 'utf8');

describe('Button anti-drift (FC 105 F4, T2.5)', () => {
  it('the closed set holds exactly seven files, all of them found', () => {
    expect(Object.keys(ALLOWED)).toHaveLength(7);
    expect(files.length).toBeGreaterThan(100);
    for (const allowed of Object.keys(ALLOWED)) {
      expect(files).toContain(allowed);
    }
  });

  it('no component outside the closed set writes a <button> of its own', () => {
    const drifting = files.filter(
      (file) => !(file in ALLOWED) && source(file).includes('<button')
    );
    expect(drifting).toEqual([]);
  });

  it.each(Object.keys(ALLOWED))(
    '%s still needs its own <button>, or leaves the set',
    (file) => {
      expect(source(file)).toContain('<button');
    }
  );

  it.each([
    'components/account/AccountUsersConsole.tsx',
    'components/account/AccountInventoryConsole.tsx',
    'components/account/catalog/CatalogConsole.tsx',
  ])('%s draws its tabs with the shared tab bar', (file) => {
    const text = source(file);
    expect(text).toContain('<ConsoleTabs');
    expect(text).not.toContain('role="tab"');
  });
});
