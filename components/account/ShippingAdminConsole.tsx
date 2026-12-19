'use client';

import { Plus, Save, Trash2 } from 'lucide-react';
import {
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  CHARGEABLE_WEIGHT_STRATEGY_ID,
  decideStrategyActivation,
  isFreeShippingValid,
  MAX_CENTS,
  MAX_WEIGHT_BRACKETS,
  type ShippingAdminView,
  type ShippingWeightRulesRequest,
  validateWeightBrackets,
  weightRuleSchema,
} from '@/lib/account/shippingAdminTypes';
import {
  readShippingAdmin,
  type ShippingAdminFailure,
  saveShippingConfig,
  saveShippingRules,
  saveShippingWeightRules,
} from '@/lib/api/shippingAdminClient';
import { fill, formatMoney } from '@/lib/catalog/format';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { DataTable, useLocalSearch } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { Button } from '../ui/Button';

/** `account.shipping` texts. */
export type ShippingAdminTexts = Messages['account']['shipping'];

/** A text field, like the checkout's. */
const FIELD = 'min-h-11 rounded-md border border-petroleo/30 bg-white px-3';

/** An amount in pesos as typed: digits with up to two decimals. */
const PESOS = /^\d+(\.\d{1,2})?$/;

/** The message of a refusal: the console names each code; anything else is generic. */
function failureText(texts: ShippingAdminTexts, reason: ShippingAdminFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof ShippingAdminTexts['errors']]
    : texts.errors.unknown;
}

/** Cents as the pesos a person types, always with two decimals. */
function pesosOf(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * The cents of an amount typed in pesos.
 *
 * @param text - What was typed.
 * @returns Whole cents, or null when it is not an amount from 0 to the guard.
 */
function centsOf(text: string): number | null {
  const typed = text.trim();
  if (!PESOS.test(typed)) return null;
  const cents = Math.round(Number(typed) * 100);
  return cents <= MAX_CENTS ? cents : null;
}

/** Whole grams as typed. */
const GRAMS = /^\d+$/;

/** One bracket of chargeable weight, as the API takes it. */
type WeightRule = ShippingWeightRulesRequest['rules'][number];

/** One bracket as it is typed: grams and pesos, with a key that outlives its place. */
interface BracketDraft {
  key: number;
  from: string;
  to: string;
  rate: string;
}

/**
 * The bracket a typed row means.
 *
 * @param draft - The row as typed; an empty «To» is an open bracket.
 * @returns The bracket, or null when a value is not whole grams or an amount within the guards.
 */
function ruleOf(draft: BracketDraft): WeightRule | null {
  const to = draft.to.trim();
  const from = draft.from.trim();
  const cents = centsOf(draft.rate);
  if (!GRAMS.test(from) || (to !== '' && !GRAMS.test(to)) || cents === null) {
    return null;
  }
  const parsed = weightRuleSchema.safeParse({
    minWeightGrams: Number(from),
    maxWeightGrams: to === '' ? null : Number(to),
    rateMxnCents: cents,
  });
  return parsed.success ? parsed.data : null;
}

/** What a run of a write needs from the console. */
type Run = (
  write: () => ReturnType<typeof saveShippingConfig>,
  saving: string,
  saved: (next: ShippingAdminView) => string
) => void;

/** Says an error before anything is sent. */
type Say = (text: string) => void;

/** The drafts a view starts from: the typed rate of each state. */
function draftsOf(view: ShippingAdminView): Record<number, string> {
  return Object.fromEntries(
    view.rules.map((rule) => [rule.zoneId, pesosOf(rule.rateMxnCents)])
  );
}

/**
 * The strategy the store charges with (FC 110 F1): one of those the console administers. Before
 * sending, T1.2 is asked with what the console already knows, so a strategy without rates says
 * so at once instead of waiting for the API's 409.
 *
 * @param texts - `account.shipping` texts.
 * @param view - The saved view.
 * @param locale - Language of the page, for the names of the strategies.
 * @param busy - Whether a write runs.
 * @param run - Runs a write.
 * @param say - Says an error.
 */
function StrategyForm({
  texts,
  view,
  locale,
  busy,
  run,
  say,
}: Readonly<{
  texts: ShippingAdminTexts;
  view: ShippingAdminView;
  locale: Locale;
  busy: boolean;
  run: Run;
  say: Say;
}>) {
  const id = useId();
  const [chosen, setChosen] = useState(view.config.strategyId);
  const nameOf = (strategyId: number) => {
    const entry = view.strategies.find((item) => item.id === strategyId);
    return (locale === 'en' ? entry?.nameEn : entry?.nameEs) ?? '';
  };

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = nameOf(chosen);
    const body = { ...view.config, strategyId: chosen };
    const hasRules =
      chosen === CHARGEABLE_WEIGHT_STRATEGY_ID
        ? (view.weightRules ?? []).length > 0
        : view.rules.length > 0;
    const decision = decideStrategyActivation(
      true,
      isFreeShippingValid(body),
      hasRules
    );
    if (decision === 'SHIPPING_STRATEGY_UNAVAILABLE') {
      say(fill(texts.strategyNeedsRules, { name }));
      return;
    }
    if (decision !== 'SHIPPING_CONFIG_ACCEPTED') {
      say(texts.errors[decision]);
      return;
    }
    run(
      () =>
        saveShippingConfig({
          strategyId: body.strategyId,
          isFreeShippingActive: body.isFreeShippingActive,
          freeShippingThresholdMxnCents: body.freeShippingThresholdMxnCents,
        }),
      fill(texts.savingStrategy, { name }),
      () => fill(texts.savedStrategy, { name })
    );
  }

  return (
    <form
      onSubmit={save}
      className="flex max-w-2xl flex-col gap-3"
      aria-label={texts.strategyTitle}
    >
      <h2 className="text-lg font-semibold">{texts.strategyTitle}</h2>
      <p>
        {fill(texts.strategyActive, { name: nameOf(view.config.strategyId) })}
      </p>
      <p className="text-sm text-petroleo/80">{texts.strategyNote}</p>
      <label htmlFor={id} className="font-semibold">
        {texts.strategyLabel}
      </label>
      <select
        id={id}
        value={chosen}
        onChange={(event) => setChosen(Number(event.target.value))}
        className={`${FIELD} self-start`}
      >
        {view.strategies
          .filter((entry) => entry.administrable)
          .map((entry) => (
            <option key={entry.id} value={entry.id}>
              {nameOf(entry.id)}
            </option>
          ))}
      </select>
      <Button
        icon={Save}
        type="submit"
        disabled={busy}
        variant="primary"
        className="self-start"
      >
        {busy ? texts.saving : texts.saveStrategy}
      </Button>
    </form>
  );
}

/** A typed value of a bracket. */
type BracketField = 'from' | 'to' | 'rate';

/**
 * One typed value of a bracket: grams take whole numbers, the rate an amount.
 *
 * @param field - Which value.
 * @param label - Its name, with the number of the bracket.
 * @param value - What is typed.
 * @param onChange - Receives what is typed.
 */
function BracketInput({
  field,
  label,
  value,
  onChange,
}: Readonly<{
  field: BracketField;
  label: string;
  value: string;
  onChange: (value: string) => void;
}>) {
  return (
    <input
      inputMode={field === 'rate' ? 'decimal' : 'numeric'}
      autoComplete="off"
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`${FIELD} w-32`}
    />
  );
}

/**
 * The brackets of chargeable weight, the same for all of Mexico (FC 110 F1): rows of «From»,
 * «To» and rate that can be added and removed, judged by T1.1 before they are sent and saved as a
 * whole. A new row starts where the last one ends.
 *
 * @param texts - `account.shipping` texts.
 * @param view - The saved view.
 * @param busy - Whether a write runs.
 * @param run - Runs a write.
 * @param say - Says an error.
 */
function WeightBracketsForm({
  texts,
  view,
  busy,
  run,
  say,
}: Readonly<{
  texts: ShippingAdminTexts;
  view: ShippingAdminView;
  busy: boolean;
  run: Run;
  say: Say;
}>) {
  const next = useRef(0);
  const keyed = (draft: Omit<BracketDraft, 'key'>): BracketDraft => {
    next.current += 1;
    return { ...draft, key: next.current };
  };
  const [drafts, setDrafts] = useState<BracketDraft[]>(() =>
    (view.weightRules ?? []).map((rule) =>
      keyed({
        from: String(rule.minWeightGrams),
        to: rule.maxWeightGrams === null ? '' : String(rule.maxWeightGrams),
        rate: pesosOf(rule.rateMxnCents),
      })
    )
  );

  const change = (key: number, field: BracketField, value: string) =>
    setDrafts((current) =>
      current.map((draft) =>
        draft.key === key ? { ...draft, [field]: value } : draft
      )
    );

  function add() {
    setDrafts((current) => [
      ...current,
      keyed({ from: current.at(-1)?.to ?? '0', to: '', rate: '' }),
    ]);
  }

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const rules = drafts.map(ruleOf);
    if (rules.includes(null)) {
      say(texts.invalidWeight);
      return;
    }
    const typed = rules as WeightRule[];
    const verdict = validateWeightBrackets(typed);
    if (verdict !== 'WEIGHT_BRACKETS_ACCEPTED') {
      say(texts.errors[verdict]);
      return;
    }
    const count = { count: typed.length };
    run(
      () => saveShippingWeightRules({ rules: typed }),
      fill(texts.savingWeight, count),
      () => fill(texts.savedWeight, count)
    );
  }

  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-3"
      aria-label={texts.weightTitle}
    >
      <h2 className="text-lg font-semibold">{texts.weightTitle}</h2>
      <p className="max-w-2xl text-sm">{texts.weightIntro}</p>
      <DataTable
        caption={texts.weightCaption}
        columns={[
          texts.weightFrom,
          texts.weightTo,
          texts.weightRate,
          { label: texts.weightActions },
        ]}
        empty={texts.weightEmpty}
        rows={drafts.map((draft, index) => {
          const n = { n: index + 1 };
          return {
            key: draft.key,
            cells: (
              [
                ['from', texts.weightFromFor],
                ['to', texts.weightToFor],
                ['rate', texts.weightRateFor],
              ] as const
            )
              .map(([field, label]) => (
                <BracketInput
                  key={field}
                  field={field}
                  label={fill(label, n)}
                  value={draft[field]}
                  onChange={(value) => change(draft.key, field, value)}
                />
              ))
              .concat(
                <Button
                  key="remove"
                  icon={Trash2}
                  variant="ghost"
                  onClick={() =>
                    setDrafts((current) =>
                      current.filter((item) => item.key !== draft.key)
                    )
                  }
                >
                  {fill(texts.removeBracket, n)}
                </Button>
              ),
          };
        })}
      />
      <div className="flex flex-wrap gap-3">
        <Button
          icon={Plus}
          onClick={add}
          disabled={drafts.length >= MAX_WEIGHT_BRACKETS}
        >
          {texts.addBracket}
        </Button>
        <Button icon={Save} type="submit" disabled={busy} variant="primary">
          {busy ? texts.saving : texts.saveWeight}
        </Button>
      </div>
    </form>
  );
}

/**
 * The shipping console of `{area}envios/` (FC 061 F1): shown only to an account with
 * `shipping:manage`, and only as a convenience, since the API refuses everyone else. It shows the
 * active strategy and lets the administrator choose it between the rate by state and the rate by
 * weight (FC 110), switch free shipping on or off with its threshold, edit the rate of each of the
 * 32 states, and the brackets of chargeable weight. Amounts are typed in pesos and travel as whole cents.
 * While a write runs the console says what it saves; once the API answered, it says what the
 * saved view now holds: the threshold of free shipping, or how many rates (FC 100 F1).
 *
 * @param texts - `account.shipping` texts.
 * @param locale - Language of the page, for the names of the states.
 */
export function ShippingAdminConsole({
  texts,
  locale,
}: Readonly<{ texts: ShippingAdminTexts; locale: Locale }>) {
  const [view, setView] = useState<ShippingAdminView | null>(null);
  const [freeOn, setFreeOn] = useState(false);
  const [threshold, setThreshold] = useState('');
  const [rates, setRates] = useState<Record<number, string>>({});
  const [note, setNote] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);
  /** Grows with each view shown, so the forms with drafts of their own start again from it. */
  const [generation, setGeneration] = useState(0);
  const search = useLocalSearch(texts.search);

  /** Shows a view: its drafts replace what was typed. */
  const show = useCallback((next: ShippingAdminView) => {
    setView(next);
    setGeneration((current) => current + 1);
    setFreeOn(next.config.isFreeShippingActive);
    setThreshold(
      next.config.freeShippingThresholdMxnCents === null
        ? ''
        : pesosOf(next.config.freeShippingThresholdMxnCents)
    );
    setRates(draftsOf(next));
  }, []);

  useEffect(() => {
    let current = true;
    void readShippingAdmin().then((result) => {
      if (!current) return;
      if (result.ok) show(result.data);
      else setNote({ tone: 'error', text: failureText(texts, result.reason) });
    });
    return () => {
      current = false;
    };
  }, [show, texts]);

  /**
   * Runs one write, saying what it saves while it runs, then shows the view it answers and says
   * what that view now holds.
   */
  async function run(
    write: () => ReturnType<typeof saveShippingConfig>,
    saving: string,
    saved: (next: ShippingAdminView) => string
  ) {
    setBusy(true);
    setNote({ tone: 'pending', text: saving });
    const result = await write();
    setBusy(false);
    if (!result.ok) {
      setNote({ tone: 'error', text: failureText(texts, result.reason) });
      return;
    }
    show(result.data);
    setNote({ tone: 'success', text: saved(result.data) });
  }

  /** What the free shipping of a saved view is, in words. */
  function freeSaved(next: ShippingAdminView): string {
    const cents = next.config.freeShippingThresholdMxnCents;
    return next.config.isFreeShippingActive && cents !== null
      ? fill(texts.savedFreeOn, { amount: formatMoney(cents, 'MXN', locale) })
      : texts.savedFreeOff;
  }

  if (view === null) {
    return note ? (
      <p role="alert" className="text-red-800">
        {note.text}
      </p>
    ) : (
      <output className="block">{texts.loading}</output>
    );
  }

  const say: Say = (text) => setNote({ tone: 'error', text });
  const runWrite: Run = (write, saving, saved) => {
    void run(write, saving, saved);
  };

  function saveFree(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = freeOn ? centsOf(threshold) : null;
    if (freeOn && (cents === null || cents === 0)) {
      setNote({ tone: 'error', text: texts.invalidAmount });
      return;
    }
    void run(
      () =>
        saveShippingConfig({
          strategyId: (view as ShippingAdminView).config.strategyId,
          isFreeShippingActive: freeOn,
          freeShippingThresholdMxnCents: cents,
        }),
      texts.savingFree,
      freeSaved
    );
  }

  function saveRates(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = (view as ShippingAdminView).zones.map((zone) => ({
      zoneId: zone.id,
      cents: centsOf(rates[zone.id] ?? ''),
    }));
    if (typed.some((entry) => entry.cents === null)) {
      setNote({ tone: 'error', text: texts.invalidAmount });
      return;
    }
    const count = { count: typed.length };
    void run(
      () =>
        saveShippingRules({
          rules: typed.map((entry) => ({
            zoneId: entry.zoneId,
            rateMxnCents: entry.cents as number,
          })),
        }),
      fill(texts.savingRates, count),
      () => fill(texts.savedRates, count)
    );
  }

  return (
    <section className="flex flex-col gap-8">
      <p className="max-w-2xl">{texts.intro}</p>
      {note && (
        <ActionNotice
          tone={note.tone}
          message={note.text}
          dismissLabel={texts.dismiss}
          onDismiss={() => setNote(null)}
        />
      )}
      <StrategyForm
        key={`strategy-${generation}`}
        texts={texts}
        view={view}
        locale={locale}
        busy={busy}
        run={runWrite}
        say={say}
      />
      <form
        onSubmit={saveFree}
        className="flex max-w-xl flex-col gap-3"
        aria-label={texts.freeTitle}
      >
        <h2 className="text-lg font-semibold">{texts.freeTitle}</h2>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={freeOn}
            onChange={(event) => setFreeOn(event.target.checked)}
            className="size-5"
          />
          {texts.freeToggle}
        </label>
        {freeOn && (
          <Field
            id="shipping-threshold"
            label={texts.freeThreshold}
            description={texts.freeDescription}
            example={texts.freeExample}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <input
                {...control}
                name="threshold"
                inputMode="decimal"
                autoComplete="off"
                value={threshold}
                onChange={(event) => setThreshold(event.target.value)}
                className={FIELD}
              />
            )}
          </Field>
        )}
        <Button
          icon={Save}
          type="submit"
          disabled={busy}
          variant="primary"
          className="self-start"
        >
          {busy ? texts.saving : texts.saveFree}
        </Button>
      </form>
      <form
        onSubmit={saveRates}
        className="flex flex-col gap-3"
        aria-label={texts.ratesTitle}
      >
        <h2 className="text-lg font-semibold">{texts.ratesTitle}</h2>
        <p className="max-w-2xl text-sm">{texts.ratesIntro}</p>
        <DataTable
          caption={texts.caption}
          search={search}
          rowHeader
          columns={[texts.state, texts.rate]}
          rows={view.zones.map((zone) => {
            const name = locale === 'en' ? zone.nameEn : zone.nameEs;
            return {
              key: zone.id,
              cells: [
                name,
                <input
                  key="rate"
                  name={`rate-${zone.code}`}
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={fill(texts.rateFor, { state: name })}
                  value={rates[zone.id] ?? ''}
                  onChange={(event) =>
                    setRates((current) => ({
                      ...current,
                      [zone.id]: event.target.value,
                    }))
                  }
                  className={`${FIELD} w-32`}
                />,
              ],
            };
          })}
        />
        <Button
          icon={Save}
          type="submit"
          disabled={busy}
          variant="primary"
          className="self-start"
        >
          {busy ? texts.saving : texts.saveRates}
        </Button>
      </form>
      <WeightBracketsForm
        key={`weight-${generation}`}
        texts={texts}
        view={view}
        busy={busy}
        run={runWrite}
        say={say}
      />
    </section>
  );
}
