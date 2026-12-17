'use client';

/**
 * The retention console (FC 095 F2, `{area}retencion/`, `orders:retention`: the owner only): the
 * preview of the orders that finished their legal term (ten years at the very least), the legal
 * hold of one order, and the permanent purge, which only runs once the owner ticks that a recent
 * backup exists. The API decides every rule and its refusal counts; this page never erases
 * anything by itself and shows what each call did.
 *
 * @module
 */
import { Eye, Lock, RotateCw, Trash2, Unlock } from 'lucide-react';
import {
  Fragment,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import { orderNumberSchema } from '@/lib/account/retentionTypes';
import {
  previewRetention,
  purgeRetention,
  type RetentionFailure,
  type RetentionPreview,
  setLegalHold,
} from '@/lib/api/retentionClient';
import { fill } from '@/lib/catalog/format';
import { NoticeSlot, type NoticeState } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import { when } from './AccountOrders';
import { Button } from '../ui/Button';
import { EmptyList } from '../ui/DataTable';

/** `account.retention` texts. */
type RetentionTexts = Messages['account']['retention'];

/** The control of a text field, like the other consoles'. */
const CONTROL =
  'min-h-11 rounded-md border border-petroleo/30 bg-white px-3 aria-invalid:border-red-700';

/** Where the preview stands. */
type Phase =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; preview: RetentionPreview };

/** The message of a refusal: the console names each code; anything else is generic. */
function failureText(texts: RetentionTexts, reason: RetentionFailure) {
  return reason in texts.errors
    ? texts.errors[reason as keyof RetentionTexts['errors']]
    : texts.errors.unknown;
}

/** Props of {@link AdminRetentionConsole}. */
interface AdminRetentionConsoleProps {
  /** `account.retention` texts. */
  texts: RetentionTexts;
  /** The word that introduces the example of a field. */
  exampleLabel: string;
  /** The language of the page, for the dates. */
  locale: Locale;
}

/**
 * The retention console.
 *
 * @param texts - `account.retention` texts.
 * @param exampleLabel - The word that introduces the example of a field.
 * @param locale - The language of the page.
 */
export function AdminRetentionConsole({
  texts,
  exampleLabel,
  locale,
}: Readonly<AdminRetentionConsoleProps>) {
  const base = useId();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [order, setOrder] = useState('');
  const [reason, setReason] = useState('');
  const [orderError, setOrderError] = useState<string | undefined>();
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    const answer = await previewRetention();
    setPhase(
      answer.ok ? { kind: 'ready', preview: answer.data } : { kind: 'failed' }
    );
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Holds or releases the order typed, after checking its shape. */
  async function hold(holding: boolean) {
    const number = order.trim().toUpperCase();
    if (!orderNumberSchema.safeParse(number).success) {
      setOrderError(texts.hold.orderInvalid);
      return;
    }
    setOrderError(undefined);
    setBusy(true);
    setNotice({
      tone: 'pending',
      text: fill(texts.hold.workingNotice, { order: number }),
    });
    const answer = await setLegalHold(number, holding, reason.trim());
    setBusy(false);
    if (!answer.ok) {
      setNotice({ tone: 'error', text: failureText(texts, answer.reason) });
      return;
    }
    setNotice({
      tone: 'success',
      text: fill(holding ? texts.hold.held : texts.hold.cleared, {
        order: answer.data.orderNumber,
      }),
    });
    void load();
  }

  /** Erases one batch, only with the backup ticked. */
  async function purge() {
    setBusy(true);
    setNotice({ tone: 'pending', text: texts.purge.workingNotice });
    const answer = await purgeRetention(backup);
    setBusy(false);
    if (!answer.ok) {
      setNotice({ tone: 'error', text: failureText(texts, answer.reason) });
      return;
    }
    setBackup(false);
    setNotice({
      tone: 'success',
      text:
        answer.data.purged === 0
          ? texts.purge.none
          : fill(texts.purge.done, { count: answer.data.purged }),
    });
    void load();
  }

  const t = texts.preview;
  return (
    <section aria-labelledby={`${base}-title`} className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2 id={`${base}-title`} className="text-2xl font-semibold">
          {texts.title}
        </h2>
        <p className="text-petroleo/80">{texts.intro}</p>
      </header>
      {/* Erasures and legal holds are records to keep: the notice stays until it is closed. */}
      <NoticeSlot
        notice={notice}
        dismissLabel={texts.dismiss}
        onDismiss={() => setNotice(null)}
        autoDismissMs={null}
      />

      <section
        aria-labelledby={`${base}-preview`}
        className="flex flex-col gap-3"
      >
        <h3 id={`${base}-preview`} className="text-lg font-semibold">
          {t.title}
        </h3>
        <Button
          icon={Eye}
          type="button"
          disabled={phase.kind === 'loading' || busy}
          onClick={() => void load()}
          variant="secondary"
          className="self-start"
        >
          {t.button}
        </Button>
        {phase.kind === 'loading' && <output>{t.loading}</output>}
        {phase.kind === 'failed' && (
          <p role="alert">
            {t.error}{' '}
            <Button
              icon={RotateCw}
              type="button"
              onClick={() => void load()}
              variant="link"
            >
              {t.retry}
            </Button>
          </p>
        )}
        {phase.kind === 'ready' && phase.preview.count === 0 && (
          <EmptyList>
            <p>{t.empty}</p>
          </EmptyList>
        )}
        {phase.kind === 'ready' && phase.preview.count > 0 && (
          <>
            <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt>{t.count}</dt>
              <dd className="font-semibold">{phase.preview.count}</dd>
              {(
                [
                  [t.oldest, phase.preview.oldest],
                  [t.newest, phase.preview.newest],
                ] as const
              ).map(([term, iso]) =>
                iso === null ? null : (
                  <Fragment key={term}>
                    <dt>{term}</dt>
                    <dd>{when(iso, locale)}</dd>
                  </Fragment>
                )
              )}
              <dt>{t.cutoff}</dt>
              <dd>{when(phase.preview.cutoff, locale)}</dd>
            </dl>
            <ul aria-label={t.caption} className="flex flex-wrap gap-2">
              {phase.preview.orderNumbers.map((number) => (
                <li
                  key={number}
                  className="rounded-md border border-petroleo/20 px-2 py-1 font-mono text-sm"
                >
                  {number}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby={`${base}-hold`} className="flex flex-col gap-3">
        <h3 id={`${base}-hold`} className="text-lg font-semibold">
          {texts.hold.title}
        </h3>
        <p>{texts.hold.intro}</p>
        <form
          noValidate
          onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
            event.preventDefault();
            void hold(true);
          }}
          aria-label={texts.hold.title}
          className="flex max-w-xl flex-col gap-3"
        >
          <Field
            id={`${base}-order`}
            label={texts.hold.fields.order.label}
            description={texts.hold.fields.order.description}
            example={texts.hold.fields.order.example}
            exampleLabel={exampleLabel}
            error={orderError}
          >
            {(control) => (
              <input
                {...control}
                className={CONTROL}
                value={order}
                maxLength={17}
                autoComplete="off"
                onChange={(event) => setOrder(event.target.value)}
              />
            )}
          </Field>
          <Field
            id={`${base}-reason`}
            label={texts.hold.fields.reason.label}
            description={texts.hold.fields.reason.description}
            example={texts.hold.fields.reason.example}
            exampleLabel={exampleLabel}
          >
            {(control) => (
              <input
                {...control}
                className={CONTROL}
                value={reason}
                maxLength={240}
                autoComplete="off"
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-3">
            <Button
              icon={Lock}
              type="submit"
              disabled={busy}
              variant="secondary"
            >
              {busy ? texts.hold.applying : texts.hold.set}
            </Button>
            <Button
              icon={Unlock}
              type="button"
              disabled={busy}
              onClick={() => void hold(false)}
              variant="secondary"
            >
              {texts.hold.clear}
            </Button>
          </div>
        </form>
      </section>

      <section
        aria-labelledby={`${base}-purge`}
        className="flex flex-col gap-3 rounded-xl border border-red-700/40 p-4"
      >
        <h3 id={`${base}-purge`} className="text-lg font-semibold">
          {texts.purge.title}
        </h3>
        <p>{texts.purge.warning}</p>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={backup}
            onChange={(event) => setBackup(event.target.checked)}
            className="mt-1 size-5"
          />
          <span>{texts.purge.backup}</span>
        </label>
        <Button
          icon={Trash2}
          type="button"
          disabled={busy || !backup}
          onClick={() => void purge()}
          variant="secondary"
          className="self-start"
        >
          {busy ? texts.purge.applying : texts.purge.button}
        </Button>
      </section>
    </section>
  );
}
