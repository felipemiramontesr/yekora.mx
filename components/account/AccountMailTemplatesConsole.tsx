'use client';

/**
 * The mail panel (FC 102, `{area}correos/`, `mail:templates`: the owner and the administrators):
 * every kind of mail the store sends, in Spanish and English, as it arrives, rendered by the API
 * with made-up data. It shows which kinds the store may rewrite and which fields and tokens, and
 * which are locked for security or the law.
 *
 * F1: the 11 rewritable kinds are edited here, field by field as their rules allow, with buttons
 * that insert their tokens, a live preview the API renders without saving (T1.4), a save (T1.1)
 * and «Restaurar original» (Enmienda 3), each confirmed by an `<ActionNotice />`. The API is the
 * only judge of a draft: this console never decides what passes.
 *
 * F2: «Enviarme una prueba» queues any of the 25 kinds, with its saved words, to the person's own
 * e-mail, five an hour (T1.3). The API picks the address; the console sends none.
 *
 * The HTML of a mail is shown in an `<iframe sandbox="" srcDoc>`: no script runs, no form sends,
 * nothing reaches this page or its cookies. Its plain text is shown beside it, as text.
 *
 * @module
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Locale, Messages } from '@/app/i18n';
import {
  MAIL_TEMPLATE_CATEGORIES,
  type MailTemplate,
  type MailTemplateCategory,
  type MailTemplateDraft,
  type MailToken,
} from '@/lib/account/mailTemplateTypes';
import {
  listMailTemplates,
  previewMailTemplate,
  resetMailTemplate,
  saveMailTemplate,
  testSendMailTemplate,
} from '@/lib/api/mailTemplatesClient';
import { fill } from '@/lib/catalog/format';
import { type NoticeState, NoticeSlot } from '../ui/ActionNotice';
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

  /** Puts the entry the API answered after a save or a reset in place of the old one. */
  const replace = useCallback((next: MailTemplate) => {
    // A save or a reset starts from an open entry, so the list is ready.
    setPhase((current) => ({
      kind: 'ready',
      templates: (current as Extract<Phase, { kind: 'ready' }>).templates.map(
        (template) =>
          template.eventType === next.eventType &&
          template.locale === next.locale
            ? next
            : template
      ),
    }));
  }, []);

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
          <TemplateDetail
            texts={texts}
            template={open}
            locale={locale}
            exampleLabel={exampleLabel}
            onChanged={replace}
          />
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
  exampleLabel: string;
  /** Takes the entry the API answered after a save or a reset. */
  onChanged: (template: MailTemplate) => void;
}

/**
 * One kind of mail in one language: its rules, who last saved its words, its editor when the
 * store may rewrite it, and its preview.
 *
 * @param texts - `account.mailTemplates` texts.
 * @param template - The kind of mail in one language.
 * @param locale - The language of the page.
 * @param exampleLabel - The word that introduces the example of a field.
 * @param onChanged - Takes the entry the API answered after a save or a reset.
 */
function TemplateDetail({
  texts,
  template,
  locale,
  exampleLabel,
  onChanged,
}: Readonly<TemplateDetailProps>) {
  const id = useId();
  const name = kindName(texts, template.eventType);
  const [notice, setNotice] = useState<NoticeState>(null);
  return (
    <article aria-labelledby={id} className="flex min-w-0 flex-col gap-4">
      <h3 id={id} className="text-lg font-semibold">
        {name}
      </h3>
      <NoticeSlot
        notice={notice}
        dismissLabel={texts.editor.dismiss}
        onDismiss={() => setNotice(null)}
      />
      <p className="text-petroleo/80">{sourceLine(texts, template, locale)}</p>
      <TestSend
        // Another kind or language is another test, with its own key.
        key={`${template.eventType}|${template.locale}`}
        texts={texts}
        template={template}
        name={name}
        setNotice={setNotice}
      />
      {template.editable ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt>{texts.fields}</dt>
          <dd>
            {template.editableFields
              .map((field) => texts.fieldNames[field])
              .join(', ')}
          </dd>
        </dl>
      ) : (
        <p>{texts.lockedNote}</p>
      )}
      {template.editable ? (
        <TemplateEditor
          // A new entry (another kind, a save, a reset) starts a new draft.
          key={`${template.eventType}|${template.locale}|${template.version}|${template.source}`}
          texts={texts}
          template={template}
          name={name}
          exampleLabel={exampleLabel}
          onChanged={onChanged}
          setNotice={setNotice}
        />
      ) : (
        <MailPreview
          texts={texts}
          name={name}
          subject={template.subject}
          html={template.preview.html}
          text={template.preview.text}
        />
      )}
    </article>
  );
}

/** Props of {@link TestSend}. */
interface TestSendProps {
  texts: MailTemplatesTexts;
  template: MailTemplate;
  name: string;
  /** Tells the outcome of the test. */
  setNotice: (notice: NoticeState) => void;
}

/**
 * «Enviarme una prueba» (FC 102 F2, T1.3): queues the kind in its language to the person's own
 * e-mail, with the saved words. Each press is one test with its own key; while one is on its
 * way, the button waits.
 *
 * @param texts - `account.mailTemplates` texts.
 * @param template - The kind of mail in one language.
 * @param name - The kind's name, for the notices.
 * @param setNotice - Tells the outcome of the test.
 */
function TestSend({
  texts,
  template,
  name,
  setNotice,
}: Readonly<TestSendProps>) {
  const id = useId();
  const words = texts.testSend;
  const [busy, setBusy] = useState(false);
  const language = texts.locales[template.locale];

  const send = async () => {
    setBusy(true);
    setNotice({
      tone: 'pending',
      text: fill(words.sending, { name, language }),
    });
    const answer = await testSendMailTemplate(
      template.eventType,
      template.locale
    );
    setBusy(false);
    if (answer.ok) {
      setNotice({
        tone: 'success',
        text: fill(words.sent, { name, language }),
      });
      return;
    }
    setNotice({
      tone: 'error',
      text:
        answer.reason === 'TEST_MAIL_RATE_LIMITED'
          ? words.limited
          : refusalText(texts, answer.reason),
    });
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={busy}
        aria-describedby={`${id}-hint`}
        onClick={() => void send()}
        className="tap-target rounded-md border border-petroleo px-4 font-semibold disabled:opacity-50"
      >
        {words.button}
      </button>
      <p id={`${id}-hint`} className="text-sm text-petroleo/80">
        {words.hint}
      </p>
    </div>
  );
}

/** Props of {@link MailPreview}. */
interface MailPreviewProps {
  texts: MailTemplatesTexts;
  name: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * A mail as it arrives: its subject, its HTML in a sandboxed frame and its plain text.
 *
 * @param texts - `account.mailTemplates` texts.
 * @param name - The kind's name, for the frame's title.
 * @param subject - The subject, resolved.
 * @param html - The HTML body, for `srcDoc` only.
 * @param text - The plain-text body.
 */
function MailPreview({
  texts,
  name,
  subject,
  html,
  text,
}: Readonly<MailPreviewProps>) {
  return (
    <>
      <p>
        <span className="font-semibold">{texts.subject}:</span> {subject}
      </p>
      <iframe
        title={fill(texts.preview, { name })}
        sandbox=""
        srcDoc={html}
        className="h-[36rem] w-full rounded-md border border-petroleo/20 bg-white"
      />
      <details>
        <summary className="tap-target cursor-pointer font-semibold">
          {texts.plainText}
        </summary>
        <pre className="overflow-x-auto whitespace-pre-wrap rounded-md bg-petroleo/5 p-3 text-sm">
          {text}
        </pre>
      </details>
    </>
  );
}

/** The words of a draft as the console holds them. */
interface Draft {
  subject: string;
  heading: string;
  paragraphs: string[];
}

/** The most paragraphs a rewritten mail may have (the API's limit, T1.1). */
const PARAGRAPHS_MAX = 6;

/** How long the typing rests before the preview is asked for again. */
const PREVIEW_DELAY_MS = 500;

/** Where the draft's preview stands. */
type DraftPreview =
  | { kind: 'saved' }
  | { kind: 'loading' }
  | { kind: 'ready'; subject: string; html: string; text: string }
  | { kind: 'refused'; message: string };

/** A refusal of the API as the person reads it. */
function refusalText(texts: MailTemplatesTexts, reason: string): string {
  return reason in texts.editor.errors
    ? texts.editor.errors[
        reason as keyof MailTemplatesTexts['editor']['errors']
      ]
    : texts.editor.errors.generic;
}

/** Whether the store may rewrite only the invitation's welcome. */
const welcomeOnly = (template: MailTemplate) =>
  template.editableFields.includes('paragraphs[0]');

/** The body a draft is sent as: the welcome alone for the invitation, every field otherwise. */
function bodyOf(template: MailTemplate, draft: Draft): MailTemplateDraft {
  return welcomeOnly(template)
    ? { paragraphs: draft.paragraphs.slice(0, 1) }
    : draft;
}

/** One text with a token put in place of the selection, and where the caret goes after it. */
function inserted(
  value: string,
  token: string,
  start: number,
  end: number
): { value: string; caret: number } {
  const text = `{${token}}`;
  return {
    value: `${value.slice(0, start)}${text}${value.slice(end)}`,
    caret: start + text.length,
  };
}

/** Props of {@link TemplateEditor}. */
interface TemplateEditorProps {
  texts: MailTemplatesTexts;
  template: MailTemplate;
  name: string;
  exampleLabel: string;
  onChanged: (template: MailTemplate) => void;
  /** Tells the outcome of a save or a restore; it outlives this editor, which a save renews. */
  setNotice: (notice: NoticeState) => void;
}

/** The field a token goes into: `subject`, `heading` or the index of a paragraph. */
type FieldKey = 'subject' | 'heading' | number;

/**
 * The editor of one rewritable kind in one language (FC 102 F1): only its fields, the buttons of
 * its tokens, the preview of the draft rendered by the API as the person types, the save and the
 * restore. The draft never leaves the page until the person saves it.
 *
 * @param texts - `account.mailTemplates` texts.
 * @param template - The kind of mail in one language, as saved.
 * @param name - The kind's name, for the notices.
 * @param exampleLabel - The word that introduces the example of a field.
 * @param onChanged - Takes the entry the API answered after a save or a reset.
 * @param setNotice - Tells the outcome of a save or a restore.
 */
function TemplateEditor({
  texts,
  template,
  name,
  exampleLabel,
  onChanged,
  setNotice,
}: Readonly<TemplateEditorProps>) {
  const base = useId();
  const words = texts.editor;
  const saved = useMemo<Draft>(
    () => ({
      subject: template.subject,
      heading: template.heading,
      paragraphs: [...template.paragraphs],
    }),
    [template]
  );
  const [draft, setDraft] = useState<Draft>(saved);
  // A stable key for each paragraph, so removing one never moves another's state.
  const [rows, setRows] = useState(() =>
    saved.paragraphs.map((_, index) => index)
  );
  const lastRow = useRef(saved.paragraphs.length - 1);
  const [preview, setPreview] = useState<DraftPreview>({ kind: 'saved' });
  const [busy, setBusy] = useState(false);
  const controls = useRef(
    new Map<FieldKey, HTMLInputElement | HTMLTextAreaElement>()
  );
  const focused = useRef<FieldKey>(0);
  const body = useMemo(() => bodyOf(template, draft), [template, draft]);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  // One key per draft: a retry of the same words is the same save.
  const saveKey = useMemo(() => crypto.randomUUID(), [body]);
  const language = texts.locales[template.locale];

  useEffect(() => {
    if (!changed) {
      setPreview({ kind: 'saved' });
      return;
    }
    setPreview({ kind: 'loading' });
    let current = true;
    const timer = setTimeout(() => {
      void previewMailTemplate(template.eventType, template.locale, body).then(
        (answer) => {
          if (!current) return;
          setPreview(
            answer.ok
              ? { kind: 'ready', ...answer.data }
              : { kind: 'refused', message: refusalText(texts, answer.reason) }
          );
        }
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [body, changed, template, texts]);

  const set = (key: FieldKey, value: string) =>
    setDraft((current) =>
      typeof key === 'number'
        ? {
            ...current,
            paragraphs: current.paragraphs.map((text, index) =>
              index === key ? value : text
            ),
          }
        : { ...current, [key]: value }
    );

  const addParagraph = () => {
    setDraft((current) => ({
      ...current,
      paragraphs: [...current.paragraphs, ''],
    }));
    lastRow.current += 1;
    const row = lastRow.current;
    setRows((current) => [...current, row]);
  };

  const removeParagraph = (index: number) => {
    focused.current = 0;
    setDraft((current) => ({
      ...current,
      paragraphs: current.paragraphs.filter((_, other) => other !== index),
    }));
    setRows((current) => current.filter((_, other) => other !== index));
  };

  const valueOf = (key: FieldKey) =>
    typeof key === 'number' ? draft.paragraphs[key] : draft[key];

  const insertToken = (token: MailToken) => {
    const key = focused.current;
    // The focused field is always on screen: removing a paragraph sends the focus to the first.
    const control = controls.current.get(key) as
      HTMLInputElement | HTMLTextAreaElement;
    const value = valueOf(key);
    const start = control.selectionStart as number;
    const end = control.selectionEnd as number;
    const next = inserted(value, token, start, end);
    set(key, next.value);
    requestAnimationFrame(() => {
      control.focus();
      control.setSelectionRange(next.caret, next.caret);
    });
  };

  const bind = (key: FieldKey) => ({
    ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => {
      if (node) controls.current.set(key, node);
      else controls.current.delete(key);
    },
    value: valueOf(key),
    onFocus: () => {
      focused.current = key;
    },
  });

  const act = async (kind: 'save' | 'reset') => {
    setBusy(true);
    setNotice({
      tone: 'pending',
      text: fill(kind === 'save' ? words.saving : words.resetting, { name }),
    });
    const answer =
      kind === 'save'
        ? await saveMailTemplate(
            template.eventType,
            template.locale,
            body,
            saveKey
          )
        : await resetMailTemplate(template.eventType, template.locale);
    setBusy(false);
    setNotice(
      answer.ok
        ? {
            tone: 'success',
            text: fill(kind === 'save' ? words.saved : words.resetDone, {
              name,
              language,
            }),
          }
        : { tone: 'error', text: refusalText(texts, answer.reason) }
    );
    if (answer.ok) onChanged(answer.data.template);
  };

  const shown =
    preview.kind === 'ready'
      ? preview
      : {
          subject: template.subject,
          html: template.preview.html,
          text: template.preview.text,
        };

  return (
    <form
      aria-labelledby={`${base}-title`}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void act('save');
      }}
    >
      <h4 id={`${base}-title`} className="font-semibold">
        {words.title}
      </h4>
      <p className="text-petroleo/80">{words.intro}</p>
      <fieldset disabled={busy} className="flex flex-col gap-4">
        <legend className="sr-only">{words.title}</legend>
        <div className="flex flex-col gap-2">
          <p id={`${base}-insert`} className="font-semibold">
            {texts.tokens}
          </p>
          <ul
            aria-labelledby={`${base}-insert`}
            className="flex flex-wrap gap-2"
          >
            {template.allowedTokens.map((token) => (
              <li key={token}>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insertToken(token)}
                  aria-label={fill(words.insertToken, {
                    token: words.tokenNames[token],
                  })}
                  className="tap-target rounded-md border border-petroleo/30 px-3 font-mono text-sm"
                >
                  {`{${token}}`}
                  {template.requiredTokens.includes(token) &&
                    ` · ${texts.required}`}
                </button>
              </li>
            ))}
          </ul>
        </div>
        {welcomeOnly(template) ? (
          <Field
            id={`${base}-p0`}
            label={words.welcome.label}
            description={words.welcome.description}
            example={words.welcome.example}
            exampleLabel={exampleLabel}
          >
            {(control) => (
              <textarea
                {...control}
                {...bind(0)}
                rows={3}
                maxLength={600}
                onChange={(event) => set(0, event.target.value)}
                className="rounded-md border border-petroleo/30 bg-white p-3"
              />
            )}
          </Field>
        ) : (
          <>
            {(['subject', 'heading'] as const).map((key) => (
              <Field
                key={key}
                id={`${base}-${key}`}
                label={words[key].label}
                description={words[key].description}
                example={words[key].example}
                exampleLabel={exampleLabel}
              >
                {(control) => (
                  <input
                    {...control}
                    {...bind(key)}
                    maxLength={160}
                    onChange={(event) => set(key, event.target.value)}
                    className={CONTROL}
                  />
                )}
              </Field>
            ))}
            {draft.paragraphs.map((_, index) => (
              <div key={rows[index]} className="flex flex-col gap-1">
                <Field
                  id={`${base}-p${index}`}
                  label={fill(words.paragraph.label, { number: index + 1 })}
                  description={words.paragraph.description}
                  example={words.paragraph.example}
                  exampleLabel={exampleLabel}
                >
                  {(control) => (
                    <textarea
                      {...control}
                      {...bind(index)}
                      rows={3}
                      maxLength={600}
                      onChange={(event) => set(index, event.target.value)}
                      className="rounded-md border border-petroleo/30 bg-white p-3"
                    />
                  )}
                </Field>
                {draft.paragraphs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeParagraph(index)}
                    className="tap-target self-start underline underline-offset-4"
                  >
                    {fill(words.removeParagraph, { number: index + 1 })}
                  </button>
                )}
              </div>
            ))}
            {draft.paragraphs.length < PARAGRAPHS_MAX && (
              <button
                type="button"
                onClick={addParagraph}
                className="tap-target self-start underline underline-offset-4"
              >
                {words.addParagraph}
              </button>
            )}
          </>
        )}
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={!changed}
            className="tap-target rounded-md bg-petroleo px-4 font-semibold text-marfil disabled:opacity-50"
          >
            {words.save}
          </button>
          <button
            type="button"
            disabled={template.source === 'default'}
            onClick={() => void act('reset')}
            className="tap-target rounded-md border border-petroleo px-4 font-semibold disabled:opacity-50"
          >
            {words.reset}
          </button>
        </div>
      </fieldset>
      {changed && <h5 className="font-semibold">{words.draftPreview}</h5>}
      {preview.kind === 'loading' && <output>{words.previewing}</output>}
      {preview.kind === 'refused' && <p role="alert">{preview.message}</p>}
      <MailPreview
        texts={texts}
        name={name}
        subject={shown.subject}
        html={shown.html}
        text={shown.text}
      />
    </form>
  );
}
