'use client';

/**
 * Receiving the merchandise of a family in its grid (FC 148 F4, T1.5): the units that arrived of each
 * size and color, for one reason and in one store. All of it enters or none does.
 *
 * @module
 */
import { ArrowLeft, PackagePlus } from 'lucide-react';
import { type SubmitEvent, useId, useState } from 'react';
import {
  acceptableMovementReason,
  MAX_STOCK,
  REASON_MAX,
  type StockRow,
} from '@/lib/account/inventoryTypes';
import { type InventoryFailure, receiveBatch } from '@/lib/api/inventoryClient';
import { fill } from '@/lib/catalog/format';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { TextField } from '../ui/TextField';
import { useKeyedWrite, WriteNotice } from './consoleParts';
import {
  FamilyGrid,
  nameIn,
  type StockFamily,
  type StockWords,
  storeName,
  useWholeFamily,
} from './InventoryFamilyRows';
import { StorePicker, type StorePickerTexts } from './StorePicker';
import { failureText, unitsOf } from './StockTransfersPanel';
import { FIELD } from './usersShared';

/** What the form needs of the console. */
interface FormProps {
  words: StockWords;
  family: StockFamily;
  onReceived: (message: string) => void;
}

/** One cell of the grid: what there is, and the box of what arrived. */
function UnitsBox({
  words,
  row,
  value,
  onType,
}: Readonly<{
  words: StockWords;
  row: StockRow;
  value: string;
  onType: (units: string) => void;
}>) {
  const id = useId();
  const t = words.texts.families.receive;
  return (
    <div className="flex items-center gap-2 [&_label]:sr-only [&_p]:sr-only">
      <Field
        id={id}
        label={fill(t.units, { name: nameIn(words, row) })}
        description={t.unitsDescription}
        example={t.unitsExample}
        exampleLabel={words.exampleLabel}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={7}
            value={value}
            onChange={(event) => onType(event.target.value.trim())}
            className={`${FIELD} w-20 min-w-0`}
          />
        )}
      </Field>
      <span className="text-sm text-petroleo/80">
        {fill(t.now, { n: row.stock })}
      </span>
    </div>
  );
}

/** The grid of one store and the reason, once the store is known. */
function ReceiveGrid({
  words,
  family,
  store,
  onReceived,
}: Readonly<FormProps & { store: number | undefined }>) {
  const { texts } = words;
  const t = texts.families.receive;
  const base = useId();
  const { rows, error } = useWholeFamily(words, family, store);
  const [typed, setTyped] = useState<Readonly<Record<number, string>>>({});
  const [reason, setReason] = useState('');
  const write = useKeyedWrite<InventoryFailure>((failure) =>
    failureText(texts, failure)
  );
  if (error !== null) {
    return (
      <p role="alert" className="text-red-800">
        {error}
      </p>
    );
  }
  if (rows === null) return <output className="block">{words.loading}</output>;

  const name = nameIn(words, family);
  // An empty box is a combination that did not arrive.
  const filled = rows.flatMap(({ productId }) => {
    const text = typed[productId] ?? '';
    return text === ''
      ? []
      : [{ productId, quantityDelta: unitsOf(text, 1, MAX_STOCK) }];
  });
  const isWrong = filled.some(({ quantityDelta }) => quantityDelta === null);
  const units = filled.reduce((sum, one) => sum + (one.quantityDelta ?? 0), 0);
  const ready =
    filled.length > 0 && !isWrong && acceptableMovementReason(reason);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const received = await write.send((key) =>
      receiveBatch(
        {
          // The button is enabled only while every box that is filled holds units.
          items: filled as { productId: number; quantityDelta: number }[],
          reason: reason.trim(),
          ...(store === undefined ? {} : { locationId: store }),
        },
        key
      )
    );
    if (received) onReceived(fill(t.done, { units, name }));
  }

  return (
    <form
      noValidate
      aria-label={fill(t.title, { name })}
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <FamilyGrid
        words={words}
        caption={fill(t.grid, { name })}
        rows={rows.filter((row) => row.isActive)}
      >
        {(row) => (
          <UnitsBox
            words={words}
            row={row}
            value={typed[row.productId] ?? ''}
            onType={(text) => {
              write.edited();
              setTyped((now) => ({ ...now, [row.productId]: text }));
            }}
          />
        )}
      </FamilyGrid>
      <output className="block font-semibold">
        {isWrong ? t.invalid : fill(t.total, { units, n: filled.length })}
      </output>
      <div className="max-w-md">
        <TextField
          id={`${base}-reason`}
          label={texts.form.reasonLabel}
          description={texts.form.reasonDescription}
          example={texts.form.reasonExample}
          exampleLabel={words.exampleLabel}
          input={{
            value: reason,
            maxLength: REASON_MAX,
            autoComplete: 'off',
            onChange: (event) => {
              write.edited();
              setReason(event.target.value);
            },
          }}
        />
      </div>
      <WriteNotice
        write={write}
        working={fill(t.working, { name })}
        dismissLabel={texts.dismiss}
      />
      <Button
        icon={PackagePlus}
        type="submit"
        variant="primary"
        disabled={!ready || write.busy}
        className="self-start"
      >
        {t.submit}
      </Button>
    </form>
  );
}

/**
 * The form that receives the merchandise of a family. Whoever works in several stores says first in
 * which one it arrived, unless the list already shows only one.
 *
 * @param words - The words of the console, with the stores of the session.
 * @param storeTexts - `account.locations.picker` texts.
 * @param family - The family whose merchandise arrived.
 * @param listed - The store of the list, or none for every one.
 * @param onReceived - Takes what to say once it entered.
 * @param onBack - Goes back to the list.
 */
export function BatchReceiveForm({
  words,
  storeTexts,
  family,
  store: listed,
  onReceived,
  onBack,
}: Readonly<
  FormProps & {
    storeTexts: StorePickerTexts;
    store: number | undefined;
    onBack: () => void;
  }
>) {
  const t = words.texts.families.receive;
  const [chosen, setChosen] = useState(listed);
  const isMany = words.stores.length > 1;
  return (
    <section className="flex flex-col gap-4">
      <Button
        icon={ArrowLeft}
        onClick={onBack}
        variant="link"
        className="self-start"
      >
        {words.texts.form.back}
      </Button>
      <h2 className="text-lg font-semibold">
        {fill(t.title, { name: nameIn(words, family) })}
      </h2>
      <p>{t.intro}</p>
      {listed === undefined ? (
        <StorePicker
          texts={storeTexts}
          exampleLabel={words.exampleLabel}
          stores={words.stores}
          value={chosen}
          onChange={setChosen}
        />
      ) : (
        <p>
          <span className="font-semibold">{words.texts.store}: </span>
          {storeName(words, listed)}
        </p>
      )}
      {(chosen !== undefined || !isMany) && (
        <ReceiveGrid
          // Another store has other units: the grid starts again.
          key={chosen}
          words={words}
          family={family}
          store={chosen}
          onReceived={onReceived}
        />
      )}
    </section>
  );
}
