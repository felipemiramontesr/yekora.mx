// @vitest-environment jsdom
/**
 * FC 078 F1 and FC 122 evidence of «Where do we deliver?» (T2.6, T2.3; FC 122 T1.1): only an
 * account opens it, it lists the saved addresses, failures are said and retried, no postal code is
 * ever typed in it and none is kept in the browser.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { syncHeaderUser } from '@/lib/account/headerSession';
import { listAddresses, updateAddress } from '@/lib/api/accountDataClient';
import { getDestinationStore } from '@/lib/cart/destinationStore';
import { DeliveryLocationModal } from './DeliveryLocationModal';

vi.mock('@/lib/account/headerSession', () => ({ syncHeaderUser: vi.fn() }));
vi.mock('@/lib/api/accountDataClient', () => ({
  listAddresses: vi.fn(),
  updateAddress: vi.fn(),
}));

const texts = getMessages('es-MX').header.delivery;
const list = vi.mocked(listAddresses);
const update = vi.mocked(updateAddress);
const sync = vi.mocked(syncHeaderUser);
const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = { ok: false as const, reason: 'offline' } as never;

const address = (over: Record<string, unknown>) => ({
  id: 'a1',
  isDefault: false,
  isComplete: true,
  stateCode: 'ZAC',
  postalCode: '98000',
  label: null,
  street: 'Av. Hidalgo',
  ...over,
});
const book = (...items: unknown[]) => ok({ items, max: 5 }) as never;

const onClose = vi.fn();
const show = () =>
  render(
    <DeliveryLocationModal
      texts={texts}
      accountHref="/cuenta/datos/"
      onClose={onClose}
    />
  );

/** jsdom has no <dialog> methods: showModal only has to open it, as the browser does. */
const showModal = vi.fn(function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
});

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = showModal;
  for (const mock of [list, update, sync, onClose, showModal]) mock.mockClear();
  sessionStorage.clear();
  getDestinationStore().setState(null);
});
afterEach(cleanup);

describe('the dialog', () => {
  it('opens as a modal and closes from its button and when the browser closes it', () => {
    list.mockResolvedValue(book());
    show();
    expect(showModal).toHaveBeenCalledOnce();
    expect(screen.getByRole('dialog', { name: texts.title })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: texts.close }));
    fireEvent(screen.getByRole('dialog'), new Event('close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('the dialog of an account', () => {
  it('lists its addresses and makes the chosen one the default, keeping no postal code', async () => {
    list.mockResolvedValue(
      book(
        address({ id: 'a1', isDefault: true, label: 'Casa' }),
        address({
          id: 'a2',
          stateCode: 'JAL',
          postalCode: '44100',
          street: null,
        })
      )
    );
    show();
    expect(screen.getByText(texts.loading)).toBeTruthy();
    const chosen = await screen.findByRole('button', { name: /^Jal\. 44100/ });
    expect(
      screen.getByRole('button', { name: /Casa · Zac\. 98000/ }).textContent
    ).toContain(texts.current);
    expect(screen.queryByRole('textbox')).toBeNull();
    update.mockResolvedValueOnce(no);
    fireEvent.click(chosen);
    // The notice names the place being chosen, while it is saved and when it was refused.
    expect(
      screen.getByText(texts.savingNotice.replace('{address}', 'Jal. 44100'))
    ).toBeTruthy();
    const refused = texts.failedSave.replace('{address}', 'Jal. 44100');
    expect(await screen.findByText(refused)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: texts.dismiss }));
    expect(screen.queryByText(refused)).toBeNull();
    update.mockResolvedValue(
      ok({ id: 'a2', isDefault: true, isComplete: true })
    );
    fireEvent.click(chosen);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(update).toHaveBeenLastCalledWith('a2', { isDefault: true });
    expect(sync).toHaveBeenCalled();
    expect(getDestinationStore().getSnapshot()).toBe('JAL');
    const kept = JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    expect(kept).not.toContain('44100');
  });

  it('asks no postal code of an account with no address and offers the way to its data', async () => {
    list.mockResolvedValue(book());
    show();
    await waitFor(() => expect(screen.queryByText(texts.loading)).toBeNull());
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('form')).toBeNull();
    const link = screen.getByRole('link', { name: texts.manage });
    expect(link.getAttribute('href')).toBe('/cuenta/datos/');
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    expect(onClose).toHaveBeenCalled();
  });

  it('names an address of a state it does not know by its code', async () => {
    list.mockResolvedValue(book(address({ stateCode: 'XXX', street: null })));
    show();
    expect(
      await screen.findByRole('button', { name: /^XXX 98000/ })
    ).toBeTruthy();
  });

  it('says when the addresses cannot be read, and retries', async () => {
    list.mockResolvedValueOnce(no).mockResolvedValue(book(address({})));
    show();
    expect(await screen.findByText(texts.failedLoad)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: texts.retry }));
    expect(
      await screen.findByRole('button', { name: /Av\. Hidalgo/ })
    ).toBeTruthy();
  });
});
