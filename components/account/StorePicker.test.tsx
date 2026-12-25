// @vitest-environment jsdom
/**
 * FC 131 F1 evidence of the store picker: nothing with no store, its name with one, a choice with
 * several, and which stores the session reaches while the API answers, refuses or arrives late.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { LocationView } from '@/lib/account/locationTypes';
import { listLocations } from '@/lib/api/locationsClient';
import { StorePicker, useReachedStores } from './StorePicker';

vi.mock('@/lib/api/locationsClient', () => ({ listLocations: vi.fn() }));

const api = vi.mocked(listLocations);
const t = getMessages('es-MX').account.locations.picker;
const store = (id: number, name: string, isActive = true): LocationView => ({
  id,
  code: name.toUpperCase(),
  name,
  isWebFulfillment: false,
  isActive,
});
const NORTH = store(7, 'Norte');
const SOUTH = store(9, 'Sur');

function show(
  stores: LocationView[],
  more: Partial<Parameters<typeof StorePicker>[0]> = {}
) {
  const onChange = vi.fn();
  const { container } = render(
    <StorePicker
      texts={t}
      exampleLabel="Ejemplo"
      stores={stores}
      value={undefined}
      onChange={onChange}
      {...more}
    />
  );
  return { container, onChange };
}
const options = () =>
  screen.getAllByRole('option').map((option) => option.textContent);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('StorePicker', () => {
  it('draws nothing with no store, and only the name with one', () => {
    expect(show([]).container.innerHTML).toBe('');
    show([NORTH]);
    expect(screen.getByText('Tienda: Norte')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('offers each store and the choice still to make, and hands over the one chosen or none', () => {
    const { onChange } = show([NORTH, SOUTH], { value: 7 });
    const choice = screen.getByLabelText(t.label) as HTMLSelectElement;
    expect(choice.value).toBe('7');
    expect(options()).toEqual([t.choose, 'Norte', 'Sur']);
    fireEvent.change(choice, { target: { value: '9' } });
    fireEvent.change(choice, { target: { value: '' } });
    expect(onChange.mock.calls).toEqual([[9], [undefined]]);
  });

  it('means every store where a list can show them all, under the name given', () => {
    show([NORTH, SOUTH], { every: true, label: 'Tienda que recibe' });
    expect(screen.getByLabelText('Tienda que recibe')).toBeTruthy();
    expect(options()[0]).toBe(t.all);
  });
});

describe('useReachedStores', () => {
  it('knows the active stores once the API answers, and hides nothing before', async () => {
    api.mockResolvedValue({
      ok: true,
      data: { items: [NORTH, store(8, 'Vieja', false)] },
    });
    const { result } = renderHook(() => useReachedStores());
    expect(result.current).toMatchObject({ ready: false, stores: [] });
    expect(result.current.reaches(9)).toBe(true);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.stores).toEqual([NORTH]);
    expect([7, 8, undefined].map(result.current.reaches)).toEqual([
      true,
      false,
      true,
    ]);
  });

  it('leaves the decision to the API when the session may not list its stores', async () => {
    api.mockResolvedValue({ ok: false, reason: 'PERMISSION_DENIED' });
    const { result } = renderHook(() => useReachedStores());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.stores).toEqual([]);
    expect(result.current.reaches(7)).toBe(true);
  });

  it('ignores an answer that arrives once the console is closed', async () => {
    let answer: (value: Awaited<ReturnType<typeof listLocations>>) => void =
      vi.fn();
    api.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    const { result, unmount } = renderHook(() => useReachedStores());
    unmount();
    await act(async () => answer({ ok: true, data: { items: [NORTH] } }));
    expect(result.current.ready).toBe(false);
  });
});
