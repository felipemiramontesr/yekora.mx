'use client';

import { Globe, Pencil, Plus, Power, PowerOff, Save, X } from 'lucide-react';
import { type SubmitEvent, useCallback, useEffect, useState } from 'react';
import type { Messages } from '@/app/i18n';
import type { LocationChange, LocationView } from '@/lib/account/locationTypes';
import {
  createLocation,
  listLocations,
  type LocationsFailure,
  updateLocation,
} from '@/lib/api/locationsClient';
import { fill } from '@/lib/catalog/format';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Button } from '../ui/Button';
import { DataTable } from '../ui/DataTable';
import { TextField } from '../ui/TextField';
import { useKeyedWrite, WriteNotice } from './consoleParts';

/** The words of the console (`account.locations`). */
type LocationsTexts = Messages['account']['locations'];

/** What can be done to a store from its row. */
type Step = keyof LocationsTexts['steps'];

/** The pictogram of each step. */
const ICONS = { rename: Pencil, on: Power, off: PowerOff, web: Globe } as const;

/** What a step without data changes. */
const CHANGES: Readonly<Record<Exclude<Step, 'rename'>, LocationChange>> = {
  on: { isActive: true },
  off: { isActive: false },
  web: { isWebFulfillment: true },
};

/** The code of a store, as the API takes it. */
const CODE = /^[A-Z][A-Z0-9_]{1,31}$/;

/** The shortest name of a store. */
const NAME_MIN = 2;

/** The longest name of a store. */
const NAME_MAX = 120;

/** The words of a refusal: by name, or generic. */
function failureText(texts: LocationsTexts, reason: LocationsFailure): string {
  return reason in texts.errors
    ? texts.errors[reason as keyof LocationsTexts['errors']]
    : texts.errors.unknown;
}

/**
 * The steps a store offers. The web warehouse is never switched off, and only a store that is on
 * may take its place: the API refuses both (FC 127 P2).
 */
function stepsOf(store: LocationView): Step[] {
  if (!store.isActive) return ['rename', 'on'];
  return store.isWebFulfillment ? ['rename'] : ['rename', 'web', 'off'];
}

/** The name of a store, typed in the form that adds one and in the one that renames it. */
function NameField({
  texts,
  exampleLabel,
  id,
  value,
  onChange,
}: Readonly<{
  texts: LocationsTexts;
  exampleLabel: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
}>) {
  return (
    <TextField
      id={id}
      label={texts.name}
      {...texts.fields.name}
      exampleLabel={exampleLabel}
      input={{
        value,
        maxLength: NAME_MAX,
        autoComplete: 'off',
        onChange: (event) => onChange(event.target.value),
      }}
    />
  );
}

/**
 * One step of a store under its row: the new name, or what the step will cause and the button that
 * goes on with it.
 */
function StepForm({
  texts,
  exampleLabel,
  store,
  step,
  onDone,
  onClose,
}: Readonly<{
  texts: LocationsTexts;
  exampleLabel: string;
  store: LocationView;
  step: Step;
  onDone: (message: string) => void;
  onClose: () => void;
}>) {
  const [name, setName] = useState(store.name);
  const write = useKeyedWrite<LocationsFailure>((reason) =>
    failureText(texts, reason)
  );
  const title = `${texts.steps[step]}: ${store.name}`;
  const change = step === 'rename' ? { name: name.trim() } : CHANGES[step];

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const after = await write.send((key) =>
      updateLocation(store.id, change, key)
    );
    if (after) onDone(fill(texts.done[step], { name: after.name }));
  }

  return (
    <form
      noValidate
      aria-label={title}
      aria-busy={write.busy}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-xl flex-col gap-3"
    >
      {step === 'rename' ? (
        <NameField
          texts={texts}
          exampleLabel={exampleLabel}
          id={`store-${store.id}-name`}
          value={name}
          onChange={(value) => {
            write.edited();
            setName(value);
          }}
        />
      ) : (
        <p>{fill(texts.ask[step], { name: store.name })}</p>
      )}
      <WriteNotice
        write={write}
        working={fill(texts.saving, { name: store.name })}
        dismissLabel={texts.dismiss}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          icon={step === 'rename' ? Save : ICONS[step]}
          type="submit"
          variant={step === 'off' ? 'danger' : 'primary'}
          disabled={
            write.busy || (step === 'rename' && name.trim().length < NAME_MIN)
          }
        >
          {step === 'rename' ? texts.save : texts.confirm}
        </Button>
        <Button icon={X} disabled={write.busy} onClick={onClose}>
          {texts.cancel}
        </Button>
      </div>
    </form>
  );
}

/** The form that adds a store: its code, which never changes, and its name. */
function CreateForm({
  texts,
  exampleLabel,
  onDone,
}: Readonly<{
  texts: LocationsTexts;
  exampleLabel: string;
  onDone: (message: string) => void;
}>) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const write = useKeyedWrite<LocationsFailure>((reason) =>
    failureText(texts, reason)
  );
  const ready = CODE.test(code) && name.trim().length >= NAME_MIN;

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const created = await write.send((key) =>
      createLocation({ code, name: name.trim() }, key)
    );
    if (!created) return;
    setCode('');
    setName('');
    onDone(fill(texts.create.created, { name: created.name }));
  }

  return (
    <form
      noValidate
      aria-label={texts.create.title}
      aria-busy={write.busy}
      onSubmit={(event) => void submit(event)}
      className="flex max-w-xl flex-col gap-3"
    >
      <h3 className="text-lg font-semibold">{texts.create.title}</h3>
      <NameField
        texts={texts}
        exampleLabel={exampleLabel}
        id="store-new-name"
        value={name}
        onChange={(value) => {
          write.edited();
          setName(value);
        }}
      />
      <TextField
        id="store-new-code"
        label={texts.code}
        {...texts.fields.code}
        exampleLabel={exampleLabel}
        input={{
          value: code,
          maxLength: 32,
          autoComplete: 'off',
          autoCapitalize: 'characters',
          onChange: (event) => {
            write.edited();
            setCode(event.target.value.trim().toUpperCase());
          },
        }}
      />
      <WriteNotice
        write={write}
        working={fill(texts.create.creating, { name: name.trim() })}
        dismissLabel={texts.dismiss}
      />
      <Button
        icon={Plus}
        type="submit"
        variant="primary"
        className="self-start"
        disabled={!ready || write.busy}
      >
        {texts.create.submit}
      </Button>
    </form>
  );
}

/**
 * «Tiendas» of `/cuenta/tiendas/` (FC 131 F1): every store with its state, and the ways to add one,
 * rename it, switch it on or off, or make it the one the online store sells from. It is offered
 * only with `locations:manage`, as a convenience: the API decides. A step says what it will cause
 * before it is confirmed, because switching a store off or moving the online store changes what
 * the rest of the staff and the buyers see.
 *
 * @param texts - `account.locations` texts.
 * @param exampleLabel - The word that introduces an example.
 */
export function AccountLocationsConsole({
  texts,
  exampleLabel,
}: Readonly<{ texts: LocationsTexts; exampleLabel: string }>) {
  const [stores, setStores] = useState<readonly LocationView[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [note, setNote] = useState<NoticeState>(null);
  const [open, setOpen] = useState<{ id: number; step: Step } | null>(null);

  const load = useCallback(async () => {
    const result = await listLocations();
    if (result.ok) setStores(result.data.items);
    setFailed(result.ok ? null : failureText(texts, result.reason));
  }, [texts]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Says what a write left and reads the stores again: one step may change two of them. */
  function done(message: string) {
    setOpen(null);
    setNote({ tone: 'success', text: message });
    void load();
  }

  const rowsOf = (store: LocationView) => {
    const row = {
      key: store.id,
      cells: [
        store.name,
        store.code,
        store.isActive ? texts.active : texts.inactive,
        store.isWebFulfillment ? texts.sellsOnline : texts.notOnline,
        <span key="actions" className="flex flex-wrap gap-3">
          {stepsOf(store).map((step) => (
            <Button
              key={step}
              icon={ICONS[step]}
              variant="link"
              aria-label={`${texts.steps[step]}: ${store.name}`}
              onClick={() => {
                setNote(null);
                setOpen({ id: store.id, step });
              }}
            >
              {texts.steps[step]}
            </Button>
          ))}
        </span>,
      ],
    };
    if (open?.id !== store.id) return [row];
    return [
      row,
      {
        key: `${store.id}-step`,
        span: (
          <StepForm
            key={open.step}
            texts={texts}
            exampleLabel={exampleLabel}
            store={store}
            step={open.step}
            onDone={done}
            onClose={() => setOpen(null)}
          />
        ),
      },
    ];
  };

  return (
    <section aria-label={texts.title} className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{texts.title}</h2>
        <p className="text-petroleo/80">{texts.intro}</p>
      </div>
      {note && (
        <ActionNotice
          tone={note.tone}
          message={note.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
        />
      )}
      {failed !== null && (
        <p role="alert" className="text-red-800">
          {failed}
        </p>
      )}
      {stores === null && failed === null && (
        <output className="block">{texts.loading}</output>
      )}
      {stores !== null && (
        <>
          <DataTable
            stackBelow="lg"
            caption={texts.caption}
            rowHeader
            columns={[
              texts.name,
              texts.code,
              texts.state,
              texts.online,
              texts.actions,
            ]}
            rows={stores.flatMap(rowsOf)}
          />
          <CreateForm texts={texts} exampleLabel={exampleLabel} onDone={done} />
        </>
      )}
    </section>
  );
}
