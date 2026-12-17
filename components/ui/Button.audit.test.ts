/**
 * FC 105 F4 (T2.5) · the static anti-drift audit of the buttons. Every button of the store is a
 * {@link Button}: one shape, one focus ring, five looks, a touch target of 44 px and a name it
 * cannot lose (T1.3). Only a closed set of exactly seven files keeps a `<button` of its own, each
 * for a reason the contract names. A new `<button` in any other component fails this suite until
 * it uses Button; a file of the set that no longer needs its own button fails it too, so the set
 * never keeps an allowance nobody uses. FC 105 F5: every Button also carries a decorative
 * `lucide-react` pictogram, but three pinned ones that draw what they are by themselves.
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

/**
 * The only buttons without a pictogram (FC 105 F5), one per file, and why: none of them is an
 * action that a pictogram would name better than what it already draws.
 */
const PICTOGRAM_FREE: Readonly<Record<string, string>> = {
  'components/account/AccountMailTemplatesConsole.tsx':
    'a row of the list of templates, which shows its name and its badge',
  'components/account/AccountPrivacy.tsx':
    'a role="switch" that draws its own track and knob',
  'components/cart/CartDrawer.tsx':
    'the dimmed area behind the drawer, hidden from assistive technology',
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

  it('every <Button> carries a lucide pictogram, but the three pinned ones (FC 105 F5)', () => {
    const bare = files.flatMap((file) =>
      [...source(file).matchAll(/<Button\b[\s\S]*?(?:<\/Button>|\/>)/g)]
        .filter(
          ([button]) =>
            !button.includes(' icon={') &&
            !/<[A-Z]\w*\s+aria-hidden="true"/.test(button)
        )
        .map(() => file)
    );
    expect(bare.sort()).toEqual(
      Object.keys(PICTOGRAM_FREE).sort((a, b) => a.localeCompare(b))
    );
  });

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
