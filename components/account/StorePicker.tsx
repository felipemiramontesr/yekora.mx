'use client';

/**
 * Choosing a store in the consoles of the panel (FC 131 F1): which stores the session reaches, and
 * the control that picks one. With a single store it only says its name, so a business with one
 * store never chooses anything; with several it is a list.
 *
 * @module
 */
import { useEffect, useId, useState } from 'react';
import type { Messages } from '@/app/i18n';
import type { LocationView } from '@/lib/account/locationTypes';
import { listLocations } from '@/lib/api/locationsClient';
import { fill } from '@/lib/catalog/format';
import { Field } from '../ui/Field';
import { FIELD } from './usersShared';

/** The words of the picker (`account.locations.picker`). */
export type StorePickerTexts = Messages['account']['locations']['picker'];

/** The stores a session works in, as the consoles read them. */
export interface ReachedStores {
  /** The API already answered, with the stores or with a refusal. */
  ready: boolean;
  /** The active stores the session reaches; none while they are not known. */
  stores: readonly LocationView[];
  /**
   * Whether the session reaches a store. It says yes while the stores are not known, or when a row
   * names none, so a step is never hidden by mistake: the API decides it anyway.
   */
  reaches: (id: number | undefined) => boolean;
}

/**
 * The active stores the session reaches, asked once when the console opens. A role that may not
 * list them gets none, and its console works as it does with one store.
 *
 * @returns See {@link ReachedStores}.
 */
export function useReachedStores(): ReachedStores {
  const [answer, setAnswer] = useState<readonly LocationView[] | null>();

  useEffect(() => {
    let current = true;
    void listLocations().then((result) => {
      if (!current) return;
      setAnswer(
        result.ok ? result.data.items.filter((store) => store.isActive) : null
      );
    });
    return () => {
      current = false;
    };
  }, []);

  const stores = answer ?? [];
  return {
    ready: answer !== undefined,
    stores,
    reaches: (id) =>
      !answer || id === undefined || stores.some((store) => store.id === id),
  };
}

/**
 * Picks a store: a list with several, only its name with one, and nothing with none.
 *
 * @param texts - `account.locations.picker` texts.
 * @param exampleLabel - The word that introduces an example.
 * @param stores - The stores to choose from.
 * @param value - The store chosen, if any.
 * @param onChange - Takes the store chosen, or undefined for none.
 * @param every - Choosing none means every store (a list), instead of a choice still to make.
 * @param label - The name of the control, when «Tienda» does not say enough.
 */
export function StorePicker({
  texts,
  exampleLabel,
  stores,
  value,
  onChange,
  every = false,
  label = texts.label,
}: Readonly<{
  texts: StorePickerTexts;
  exampleLabel: string;
  stores: readonly LocationView[];
  value: number | undefined;
  onChange: (store: number | undefined) => void;
  every?: boolean;
  label?: string;
}>) {
  const id = useId();
  if (stores.length === 0) return null;
  if (stores.length === 1) {
    return (
      <p className="text-sm text-petroleo/80">
        {fill(texts.only, { name: stores[0].name })}
      </p>
    );
  }
  return (
    <div className="max-w-md">
      <Field
        id={id}
        label={label}
        description={texts.description}
        example={texts.example}
        exampleLabel={exampleLabel}
      >
        {(control) => (
          <select
            {...control}
            value={value ?? ''}
            onChange={(event) =>
              onChange(Number(event.target.value) || undefined)
            }
            className={FIELD}
          >
            <option value="">{every ? texts.all : texts.choose}</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
  );
}
