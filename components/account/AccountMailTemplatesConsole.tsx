'use client';

/**
 * The mail panel (FC 102 F0, `{area}correos/`, `mail:templates`: the owner and the administrators):
 * every kind of mail the store sends, in Spanish and English, as it arrives, rendered by the API
 * with made-up data. It shows which kinds the store may rewrite and which fields and tokens, and
 * which are locked for security or the law. It reads only: it saves and sends nothing.
 *
 * The HTML of a mail is shown in an `<iframe sandbox="" srcDoc>`: no script runs, no form sends,
 * nothing reaches this page or its cookies. Its plain text is shown beside it, as text.
 *
 * @module
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  MAIL_TEMPLATE_CATEGORIES,
  type MailTemplate,
  type MailTemplateCategory,
} from '@/lib/account/mailTemplateTypes';
import { listMailTemplates } from '@/lib/api/mailTemplatesClient';
import { fill } from '@/lib/catalog/format';
import { Field } from '../ui/Field';
import { when } from './AccountOrders';

/** `account.mailTemplates` texts. */
type MailTemplatesTexts = Messages['account']['mailTemplates'];

/** The two languages of every mail, Spanish first. */
const MAIL_LOCALES = ['es-MX', 'en'] as const;

/** One language of the mail. */
type MailLocale = (typeof MAIL_LOCALES)[number];

/** Where the list stands. */
type Phase =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; templates: MailTemplate[] };

/** The control of a select, like the other consoles'. */
const CONTROL = 'min-h-11 rounded-md border border-petroleo/30 bg-white px-3';

/** A small badge. */
const BADGE = 'rounded-full px-2 py-0.5 text-xs font-semibold';

/** Props of {@link AccountMailTemplatesConsole}. */
interface AccountMailTemplatesConsoleProps {
  /** `account.mailTemplates` texts. */
  texts: MailTemplatesTexts;
  /** The language of the page, for the dates and the first language shown. */
  locale: Locale;
  /** The word that introduces the example of a field. */
  exampleLabel: string;
}

/** The name of a kind, or the kind itself when the texts do not know it yet. */
function kindName(texts: MailTemplatesTexts, kind: string): string {
  return kind in texts.kinds
    ? texts.kinds[kind as keyof MailTemplatesTexts['kinds']]
    : kind;
}

/** Who saved a mail's words and when, or that the store's original words are sent. */
function sourceLine(
  texts: MailTemplatesTexts,
  template: MailTemplate,
  locale: Locale
): string {
  // Only the store's own words carry when they were saved; the code's never do.
  if (template.updatedAt === null) return texts.source.default;
  return fill(texts.source.custom, {
    name: template.updatedByName ?? texts.unknownEditor,
    date: when(template.updatedAt, locale),
    version: template.version,
  });
}

/**
 * The mail panel.
 *
 * @param texts - `account.mailTemplates` texts.
 * @param locale - The language of the page.
 * @param exampleLabel - The word that introduces the example of a field.
 */
export function AccountMailTemplatesConsole({
  texts,
  locale,
  exampleLabel,
}: Readonly<AccountMailTemplatesConsoleProps>) {
  const base = useId();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [category, setCategory] = useState<MailTemplateCategory | 'all'>('all');
  const [language, setLanguage] = useState<MailLocale>(locale);
  const [chosen, setChosen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    const answer = await listMailTemplates();
    setPhase(
      answer.ok
        ? { kind: 'ready', templates: answer.data.templates }
        : { kind: 'failed' }
    );
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(
    () =>
      phase.kind === 'ready'
        ? phase.templates.filter(
            (template) =>
              template.locale === language &&
              (category === 'all' || template.category === category)
          )
        : [],
    [phase, language, category]
  );
  const open =
    shown.find((template) => template.eventType === chosen) ?? shown[0];

  return (
    <section aria-labelledby={`${base}-title`} className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2 id={`${base}-title`} className="text-2xl font-semibold">
          {texts.title}
        </h2>
        <p className="text-petroleo/80">{texts.intro}</p>
      </header>

      <fieldset className="flex flex-wrap items-end gap-4">
        <legend className="sr-only">{texts.filters.label}</legend>
        <div className="max-w-xs">
          <Field
            id={`${base}-category`}
            label={texts.filters.category}
            description={texts.filters.categoryHelp}
            example={texts.filters.categoryExample}
            exampleLabel={exampleLabel}
          >
            {(control) => (
              <select
                {...control}
                className={CONTROL}
                value={category}
                onChange={(event) =>
                  setCategory(
                    event.target.value as MailTemplateCategory | 'all'
                  )
                }
              >
                {(['all', ...MAIL_TEMPLATE_CATEGORIES] as const).map(
                  (value) => (
                    <option key={value} value={value}>
                      {texts.categories[value]}
                    </option>
                  )
                )}
              </select>
            )}
          </Field>
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="font-semibold">{texts.filters.locale}</legend>
          <div className="flex gap-4">
            {MAIL_LOCALES.map((value) => (
              <label key={value} className="tap-target flex items-center gap-2">
                <input
                  type="radio"
                  name={`${base}-locale`}
                  value={value}
                  checked={language === value}
                  onChange={() => setLanguage(value)}
                />
                {texts.locales[value]}
              </label>
            ))}
          </div>
        </fieldset>
      </fieldset>

      {phase.kind === 'loading' && <output>{texts.loading}</output>}
      {phase.kind === 'failed' && (
        <p role="alert">
          {texts.error}{' '}
          <button
            type="button"
            onClick={() => void load()}
            className="underline underline-offset-4"
          >
            {texts.retry}
          </button>
        </p>
      )}
      {open !== undefined && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <nav aria-label={texts.list}>
            <ul className="flex flex-col gap-1">
              {shown.map((template) => (
                <li key={template.eventType}>
                  <button
                    type="button"
                    aria-current={template === open ? 'true' : undefined}
                    onClick={() => setChosen(template.eventType)}
                    className="tap-target flex w-full items-center justify-between gap-2 rounded-md px-3 text-left aria-[current=true]:bg-petroleo/10 aria-[current=true]:font-semibold"
                  >
                    <span>{kindName(texts, template.eventType)}</span>
                    <span
                      className={`${BADGE} ${template.editable ? 'bg-emerald-100 text-emerald-900' : 'bg-petroleo/10 text-petroleo'}`}
                    >
                      {template.editable ? texts.editable : texts.locked}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <TemplateDetail texts={texts} template={open} locale={locale} />
        </div>
      )}
    </section>
  );
}

/** Props of {@link TemplateDetail}. */
interface TemplateDetailProps {
  texts: MailTemplatesTexts;
  template: MailTemplate;
  locale: Locale;
}

/**
 * One kind of mail in one language: its rules, who last saved its words and its preview.
 *
 * @param texts - `account.mailTemplates` texts.
 * @param template - The kind of mail in one language.
 * @param locale - The language of the page.
 */
function TemplateDetail({
  texts,
  template,
  locale,
}: Readonly<TemplateDetailProps>) {
  const id = useId();
  const name = kindName(texts, template.eventType);
  return (
    <article aria-labelledby={id} className="flex min-w-0 flex-col gap-4">
      <h3 id={id} className="text-lg font-semibold">
        {name}
      </h3>
      <p className="text-petroleo/80">{sourceLine(texts, template, locale)}</p>
      {template.editable ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt>{texts.fields}</dt>
          <dd>
            {template.editableFields
              .map((field) => texts.fieldNames[field])
              .join(', ')}
          </dd>
          <dt>{texts.tokens}</dt>
          <dd>
            <ul className="flex flex-wrap gap-2">
              {template.allowedTokens.map((token) => (
                <li
                  key={token}
                  className="rounded-md border border-petroleo/20 px-2 font-mono text-sm"
                >
                  {`{${token}}`}
                  {template.requiredTokens.includes(token) &&
                    ` · ${texts.required}`}
                </li>
              ))}
            </ul>
          </dd>
        </dl>
      ) : (
        <p>{texts.lockedNote}</p>
      )}
      <p>
        <span className="font-semibold">{texts.subject}:</span>{' '}
        {template.subject}
      </p>
      <iframe
        title={fill(texts.preview, { name })}
        sandbox=""
        srcDoc={template.preview.html}
        className="h-[36rem] w-full rounded-md border border-petroleo/20 bg-white"
      />
      <details>
        <summary className="tap-target cursor-pointer font-semibold">
          {texts.plainText}
        </summary>
        <pre className="overflow-x-auto whitespace-pre-wrap rounded-md bg-petroleo/5 p-3 text-sm">
          {template.preview.text}
        </pre>
      </details>
    </article>
  );
}
