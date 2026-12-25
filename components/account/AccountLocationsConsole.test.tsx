// @vitest-environment jsdom
/**
 * FC 131 F1 evidence of «Tiendas»: the stores with their state, the steps each one offers, what a
 * step says before it is confirmed, one write per request, and each refusal by name.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { LocationView } from '@/lib/account/locationTypes';
import * as client from '@/lib/api/locationsClient';
import { fill } from '@/lib/catalog/format';
import { AccountLocationsConsole } from './AccountLocationsConsole';

vi.mock('@/lib/api/locationsClient');

const api = vi.mocked(client);
const t = getMessages('es-MX').account.locations;

const store = (patch: Partial<LocationView>): LocationView => ({
  id: 7,
  code: 'NORTE',
  name: 'Norte',
  isWebFulfillment: false,
  isActive: true,
  ...patch,
});
const WEB = store({
  id: 4,
  code: 'BODEGA',
  name: 'Bodega',
  isWebFulfillment: true,
});
const NORTH = store({});
const SOUTH = store({ id: 9, code: 'SUR', name: 'Sur', isActive: false });

const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = (reason: client.LocationsFailure) => ({
  ok: false as const,
  reason,
});

async function open() {
  render(<AccountLocationsConsole texts={t} exampleLabel="Ejemplo" />);
  await screen.findByRole('rowheader', { name: 'Bodega' });
}
const named = (step: keyof typeof t.steps, name: string) =>
  `${t.steps[step]}: ${name}`;
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const form = (name: string) => screen.getByRole('form', { name });
const sendForm = (name: string) => fireEvent.submit(form(name));
const type = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });

beforeEach(() => {
  api.listLocations.mockResolvedValue(ok({ items: [WEB, NORTH, SOUTH] }));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('«Tiendas»', () => {
  it('lists every store with its state and only the steps it can take', async () => {
    await open();
    const rows = screen.getAllByRole('row').slice(1);
    expect(
      rows.map((row) =>
        Array.from(row.querySelectorAll('td'))
          .slice(0, 3)
          .map((cell) => cell.textContent)
      )
    ).toEqual([
      ['BODEGA', t.active, t.sellsOnline],
      ['NORTE', t.active, t.notOnline],
      ['SUR', t.inactive, t.notOnline],
    ]);
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole('button')
          .map((button) => button.textContent)
      )
    ).toEqual([
      [t.steps.rename],
      [t.steps.rename, t.steps.web, t.steps.off],
      [t.steps.rename, t.steps.on],
    ]);
  });

  it.each([
    ['on', SOUTH, { isActive: true }],
    ['off', NORTH, { isActive: false }],
    ['web', NORTH, { isWebFulfillment: true }],
  ] as const)(
    '%s: says what it will cause, writes it and reads the stores again',
    async (step, target, change) => {
      await open();
      press(named(step, target.name));
      expect(
        screen.getByText(fill(t.ask[step], { name: target.name }))
      ).toBeTruthy();
      expect(api.updateLocation).not.toHaveBeenCalled();
      api.updateLocation.mockResolvedValue(ok({ ...target, ...change }));
      sendForm(named(step, target.name));
      expect(
        screen.getByText(fill(t.saving, { name: target.name }))
      ).toBeTruthy();
      const done = fill(t.done[step], { name: target.name });
      expect(await screen.findByText(done)).toBeTruthy();
      expect(api.updateLocation).toHaveBeenCalledWith(
        target.id,
        change,
        expect.any(String)
      );
      expect(api.listLocations).toHaveBeenCalledTimes(2);
      press(t.dismiss);
      expect(screen.queryByText(done)).toBeNull();
    }
  );

  it('renames a store, and waits for a name of at least two letters', async () => {
    await open();
    press(named('rename', 'Norte'));
    const box = form(named('rename', 'Norte'));
    const save = within(box).getByRole('button', {
      name: t.save,
    }) as HTMLButtonElement;
    type(within(box).getByLabelText(t.name), ' N ');
    expect(save.disabled).toBe(true);
    type(within(box).getByLabelText(t.name), ' Norte 2 ');
    expect(save.disabled).toBe(false);
    api.updateLocation.mockResolvedValue(ok(store({ name: 'Norte 2' })));
    sendForm(named('rename', 'Norte'));
    expect(
      await screen.findByText(fill(t.done.rename, { name: 'Norte 2' }))
    ).toBeTruthy();
    expect(api.updateLocation).toHaveBeenCalledWith(
      7,
      { name: 'Norte 2' },
      expect.any(String)
    );
  });

  it('explains why a store cannot be switched off, and can be left', async () => {
    await open();
    press(named('off', 'Norte'));
    api.updateLocation.mockResolvedValue(no('LOCATION_HAS_ACTIVE_OPERATIONS'));
    sendForm(named('off', 'Norte'));
    expect(
      await screen.findByText(t.errors.LOCATION_HAS_ACTIVE_OPERATIONS)
    ).toBeTruthy();
    press(t.cancel);
    expect(
      screen.queryByRole('form', { name: named('off', 'Norte') })
    ).toBeNull();
  });

  it('adds a store with its code in capitals, and empties the form', async () => {
    await open();
    const box = form(t.create.title);
    const add = within(box).getByRole('button', {
      name: t.create.submit,
    }) as HTMLButtonElement;
    const code = within(box).getByLabelText(t.code) as HTMLInputElement;
    const name = within(box).getByLabelText(t.name) as HTMLInputElement;
    type(name, 'Centro');
    type(code, '2_centro');
    expect(add.disabled).toBe(true);
    type(code, ' centro ');
    expect(code.value).toBe('CENTRO');
    expect(add.disabled).toBe(false);
    api.createLocation.mockResolvedValueOnce(no('LOCATION_CODE_TAKEN'));
    sendForm(t.create.title);
    expect(await screen.findByText(t.errors.LOCATION_CODE_TAKEN)).toBeTruthy();
    expect(code.value).toBe('CENTRO');
    api.createLocation.mockResolvedValue(
      ok(store({ id: 12, code: 'CENTRO', name: 'Centro', isActive: false }))
    );
    sendForm(t.create.title);
    expect(
      await screen.findByText(fill(t.create.created, { name: 'Centro' }))
    ).toBeTruthy();
    expect(api.createLocation).toHaveBeenLastCalledWith(
      { code: 'CENTRO', name: 'Centro' },
      expect.any(String)
    );
    expect([code.value, name.value]).toEqual(['', '']);
  });

  it('repeats a request with no answer under the same key, and a new one after an edit', async () => {
    await open();
    const box = form(t.create.title);
    type(within(box).getByLabelText(t.name), 'Centro');
    type(within(box).getByLabelText(t.code), 'CENTRO');
    api.createLocation.mockResolvedValue(no('timeout'));
    const calls = (times: number) =>
      waitFor(() => {
        expect(api.createLocation).toHaveBeenCalledTimes(times);
        expect(box.getAttribute('aria-busy')).toBe('false');
      });
    sendForm(t.create.title);
    await calls(1);
    sendForm(t.create.title);
    await calls(2);
    type(within(box).getByLabelText(t.name), 'Centro 2');
    sendForm(t.create.title);
    await calls(3);
    const keys = api.createLocation.mock.calls.map((call) => call[1]);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('says why the stores did not load, by name or in general', async () => {
    api.listLocations.mockResolvedValue(no('PERMISSION_DENIED'));
    render(<AccountLocationsConsole texts={t} exampleLabel="Ejemplo" />);
    expect(screen.getByText(t.loading)).toBeTruthy();
    expect(await screen.findByText(t.errors.PERMISSION_DENIED)).toBeTruthy();
    cleanup();
    api.listLocations.mockResolvedValue(no('invalid'));
    render(<AccountLocationsConsole texts={t} exampleLabel="Ejemplo" />);
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
  });
});
