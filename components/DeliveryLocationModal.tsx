'use client';

import { MapPin, RotateCw, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Messages } from '@/app/i18n';
import type { AddressView } from '@/lib/account/addressTypes';
import { syncHeaderUser } from '@/lib/account/headerSession';
import { listAddresses, updateAddress } from '@/lib/api/accountDataClient';
import { getDestinationStore } from '@/lib/cart/destinationStore';
import { abbreviationOf } from '@/lib/delivery/stateAbbreviations';
import { fill } from '@/lib/catalog/format';
import { NoticeSlot, type NoticeState } from './ui/ActionNotice';
import { Button } from './ui/Button';

/** `header.delivery` texts. */
type DeliveryTexts = Messages['header']['delivery'];

/** What loading the saved addresses gave. */
type Book =
  | { kind: 'loading' }
  | { kind: 'ready'; items: AddressView[] }
  | { kind: 'failed' };

/** One line that tells an address apart: its label or street, and where it is. */
function lineOf(address: AddressView): string {
  const name = address.label ?? address.street;
  const place = `${abbreviationOf(address.stateCode)} ${address.postalCode}`;
  return name ? `${name} · ${place}` : place;
}

/** The saved addresses of the account; choosing one makes it the default one. */
function SavedAddresses({
  items,
  texts,
  onChosen,
}: Readonly<{
  items: AddressView[];
  texts: DeliveryTexts;
  onChosen: () => void;
}>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<NoticeState>(null);

  async function choose(address: AddressView) {
    const named = { address: lineOf(address) };
    setBusy(address.id);
    setNote({ tone: 'pending', text: fill(texts.savingNotice, named) });
    const result = await updateAddress(address.id, { isDefault: true });
    if (!result.ok) {
      setBusy(null);
      setNote({ tone: 'error', text: fill(texts.failedSave, named) });
      return;
    }
    // The cart quotes the state of the default address; the header asks for the account again.
    // No postal code of the account is kept in the browser (FC 047 T2.3).
    getDestinationStore().setState(address.stateCode);
    await syncHeaderUser();
    onChosen();
  }

  return (
    <>
      <p className="font-semibold">{texts.saved}</p>
      <ul className="flex flex-col gap-2">
        {items.map((address) => (
          <li key={address.id}>
            <Button
              icon={MapPin}
              type="button"
              disabled={busy !== null}
              aria-pressed={address.isDefault}
              onClick={() => void choose(address)}
              variant="secondary"
              className="w-full flex-col items-start py-2 text-left"
            >
              <span>{lineOf(address)}</span>
              {address.isDefault && (
                <span className="text-sm text-petroleo/80">
                  {texts.current}
                </span>
              )}
            </Button>
          </li>
        ))}
      </ul>
      {/* Once the API answers, the dialog closes and the header shows the new place. */}
      <NoticeSlot
        notice={note}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNote(null)}
      />
    </>
  );
}

/**
 * «Where do we deliver?» (FC 078 T2.6): a native modal dialog, so the rest of the page is inert,
 * Escape closes it and the focus stays inside; a sheet from the bottom on a phone. Only a signed-in
 * account opens it (FC 122 T1.1): it chooses one of its saved addresses, and no postal code is ever
 * typed here. It only opens when the person asks for it, and it promises no delivery date.
 *
 * @param texts - `header.delivery` texts.
 * @param accountHref - Where the delivery addresses are kept.
 * @param onClose - Closes the dialog.
 */
export function DeliveryLocationModal({
  texts,
  accountHref,
  onClose,
}: Readonly<{
  texts: DeliveryTexts;
  accountHref: string;
  onClose: () => void;
}>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [book, setBook] = useState<Book>({ kind: 'loading' });

  const load = useCallback(async () => {
    setBook({ kind: 'loading' });
    const result = await listAddresses();
    setBook(
      result.ok
        ? { kind: 'ready', items: result.data.items }
        : { kind: 'failed' }
    );
  }, []);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby="delivery-dialog-title"
      className="mx-auto mb-0 mt-auto w-full max-w-full rounded-t-2xl bg-marfil p-5 text-base font-normal text-petroleo backdrop:bg-petroleo/60 md:my-auto md:max-w-md md:rounded-2xl"
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <h2 id="delivery-dialog-title" className="text-xl font-semibold">
            {texts.title}
          </h2>
          <Button icon={X} type="button" onClick={onClose} variant="link">
            {texts.close}
          </Button>
        </div>
        {book.kind === 'loading' && (
          <output className="block">{texts.loading}</output>
        )}
        {book.kind === 'failed' && (
          <div className="flex flex-col gap-2">
            <p role="alert" className="text-red-800">
              {texts.failedLoad}
            </p>
            <Button
              icon={RotateCw}
              type="button"
              onClick={() => void load()}
              variant="primary"
              className="self-start"
            >
              {texts.retry}
            </Button>
          </div>
        )}
        {book.kind === 'ready' && book.items.length > 0 && (
          <SavedAddresses items={book.items} texts={texts} onChosen={onClose} />
        )}
        <Link
          href={accountHref}
          onClick={onClose}
          className="tap-target self-start underline underline-offset-4"
        >
          {texts.manage}
        </Link>
      </div>
    </dialog>
  );
}
