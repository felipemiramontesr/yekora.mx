// @vitest-environment jsdom
/**
 * FC 102 evidence of the mail panel (T2.1, T2.4): every kind of mail in the language chosen,
 * grouped by who reads it, with what may be rewritten in it or why it is locked, who saved its
 * words, and its preview in a sandboxed frame with its plain text beside it. F1: only the fields of
 * a rewritable kind are edited, tokens go in by their buttons, the draft is previewed by the API
 * without saving, and the save and the restore are confirmed by an `<ActionNotice />`. F2: any
 * kind, locked or not, is sent as a test to the person's own e-mail, five an hour (T1.3).
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import type { MailTemplate } from '@/lib/account/mailTemplateTypes';
import * as client from '@/lib/api/mailTemplatesClient';
import { AccountMailTemplatesConsole } from './AccountMailTemplatesConsole';

vi.mock('@/lib/api/mailTemplatesClient');

const api = vi.mocked(client);
const t = getMessages('es-MX').account.mailTemplates;

/** One kind in one language, with the code's words unless told otherwise. */
const template = (
  eventType: string,
  locale: 'es-MX' | 'en',
  over: Partial<MailTemplate> = {}
): MailTemplate => ({
  eventType,
  locale,
  category: 'buyer',
  editable: true,
  editableFields: ['subject', 'heading', 'paragraphs'],
  allowedTokens: ['name', 'order', 'support'],
  requiredTokens: ['order'],
  source: 'default',
  version: 0,
  updatedAt: null,
  updatedByName: null,
  subject: `${eventType} ${locale}`,
  heading: 'Gracias',
  paragraphs: ['Hola.'],
  preview: {
    html: `<html lang="${locale}"><body>${eventType}</body></html>`,
    text: `Texto de ${eventType} en ${locale}`,
  },
  ...over,
});

const LOCKED: Partial<MailTemplate> = {
  editable: false,
  editableFields: [],
  allowedTokens: [],
  requiredTokens: [],
};

const TEMPLATES: MailTemplate[] = [
  template('ORDER_CONFIRMED', 'es-MX', {
    source: 'custom',
    version: 2,
    updatedAt: '2026-12-13T17:00:00.000Z',
    updatedByName: 'Ana Karen',
  }),
  template('ORDER_CONFIRMED', 'en'),
  template('PASSWORD_RESET', 'es-MX', LOCKED),
  template('PASSWORD_RESET', 'en', LOCKED),
  template('STAFF_INVITED', 'es-MX', {
    category: 'staff',
    editableFields: ['paragraphs[0]'],
    allowedTokens: ['roles', 'support'],
    requiredTokens: ['roles'],
    updatedAt: '2026-12-13T17:00:00.000Z',
    source: 'custom',
    version: 1,
  }),
  template('STAFF_INVITED', 'en', { category: 'staff' }),
  template('MAINTENANCE_ENABLED', 'es-MX', {
    ...LOCKED,
    category: 'operations',
  }),
  template('MAINTENANCE_ENABLED', 'en', { ...LOCKED, category: 'operations' }),
  template('NEW_KIND', 'es-MX'),
];

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const show = (locale: 'es-MX' | 'en' = 'es-MX') => {
  api.listMailTemplates.mockResolvedValue({
    ok: true as const,
    data: { templates: TEMPLATES },
  });
  return render(
    <AccountMailTemplatesConsole
      texts={t}
      locale={locale}
      exampleLabel="Ejemplo:"
    />
  );
};

const list = () => screen.getByRole('navigation', { name: t.list });
const frame = () => document.querySelector('iframe') as HTMLIFrameElement;

describe('the list of mail', () => {
  it('lists every kind in the language of the page, each one editable or locked', async () => {
    show();
    expect(screen.getByText(t.loading)).toBeTruthy();
    await screen.findByRole('navigation', { name: t.list });
    const items = within(list()).getAllByRole('button');
    expect(items.map((item) => item.textContent)).toEqual([
      `${t.kinds.ORDER_CONFIRMED}${t.editable}`,
      `${t.kinds.PASSWORD_RESET}${t.locked}`,
      `${t.kinds.STAFF_INVITED}${t.editable}`,
      `${t.kinds.MAINTENANCE_ENABLED}${t.locked}`,
      `NEW_KIND${t.editable}`,
    ]);
    expect(items[0].getAttribute('aria-current')).toBe('true');
  });

  it('filters by who reads the mail and by language', async () => {
    show();
    await screen.findByRole('navigation', { name: t.list });
    fireEvent.change(screen.getByLabelText(t.filters.category), {
      target: { value: 'operations' },
    });
    expect(
      within(list())
        .getAllByRole('button')
        .map((item) => item.textContent)
    ).toEqual([`${t.kinds.MAINTENANCE_ENABLED}${t.locked}`]);
    fireEvent.change(screen.getByLabelText(t.filters.category), {
      target: { value: 'staff' },
    });
    fireEvent.click(screen.getByLabelText(t.locales.en));
    expect(frame().getAttribute('srcdoc')).toContain('lang="en"');
    fireEvent.change(screen.getByLabelText(t.filters.category), {
      target: { value: 'all' },
    });
    expect(within(list()).getAllByRole('button')).toHaveLength(4);
  });

  it('says why the list could not be read, and reads it again', async () => {
    api.listMailTemplates.mockResolvedValue({ ok: false, reason: 'offline' });
    render(
      <AccountMailTemplatesConsole
        texts={t}
        locale="en"
        exampleLabel="Ejemplo:"
      />
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(t.error);
    api.listMailTemplates.mockResolvedValue({
      ok: true,
      data: { templates: TEMPLATES },
    });
    fireEvent.click(screen.getByRole('button', { name: t.retry }));
    await screen.findByRole('navigation', { name: t.list });
    // The page in English opens the English mail first.
    expect(frame().getAttribute('srcdoc')).toContain('lang="en"');
  });
});

describe('one kind of mail', () => {
  it('shows what may be rewritten, its tokens, who saved it, and the preview in a sandbox', async () => {
    show();
    await screen.findByRole('navigation', { name: t.list });
    expect(
      screen.getByRole('heading', { name: t.kinds.ORDER_CONFIRMED })
    ).toBeTruthy();
    expect(screen.getByText(t.fields).nextSibling?.textContent).toBe(
      'Asunto, Título, Párrafos'
    );
    expect(
      screen.getByRole('button', {
        name: `Insertar ${t.editor.tokenNames.order}`,
      }).textContent
    ).toBe(`{order} · ${t.required}`);
    expect(screen.getByText('{support}')).toBeTruthy();
    expect(screen.getByText(/Ana Karen/).textContent).toMatch(/versión 2/);
    expect(screen.getByText('ORDER_CONFIRMED es-MX')).toBeTruthy();
    expect(frame().getAttribute('sandbox')).toBe('');
    expect(frame().getAttribute('title')).toBe(
      `Vista previa de «${t.kinds.ORDER_CONFIRMED}»`
    );
    expect(screen.getByText(t.plainText)).toBeTruthy();
    expect(screen.getByText('Texto de ORDER_CONFIRMED en es-MX').tagName).toBe(
      'PRE'
    );
  });

  it('says a locked kind is not rewritten here, and that its words are the original', async () => {
    show();
    await screen.findByRole('navigation', { name: t.list });
    fireEvent.click(
      within(list()).getByText(t.kinds.PASSWORD_RESET).closest('button')!
    );
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: t.kinds.PASSWORD_RESET })
      ).toBeTruthy()
    );
    expect(screen.getByText(t.lockedNote)).toBeTruthy();
    expect(screen.queryByText(t.fields)).toBeNull();
    expect(screen.getByText(t.source.default)).toBeTruthy();
  });

  it('names an editor that no longer exists, and only the first paragraph of an invitation', async () => {
    show();
    await screen.findByRole('navigation', { name: t.list });
    fireEvent.click(
      within(list()).getByText(t.kinds.STAFF_INVITED).closest('button')!
    );
    expect(screen.getByText(new RegExp(t.unknownEditor))).toBeTruthy();
    expect(screen.getByText(t.fields).nextSibling?.textContent).toBe(
      t.fieldNames['paragraphs[0]']
    );
  });
});

const e = t.editor;

/** The kind in the editor, once the list is read. */
const openEditor = async () => {
  show();
  await screen.findByRole('navigation', { name: t.list });
};

const PREVIEW = {
  subject: 'Borrador YEK-1',
  html: '<html lang="es-MX"><body>Borrador</body></html>',
  text: 'Borrador',
};

describe('the editor (FC 102 F1)', () => {
  it('edits only the fields of the kind, previews the draft without saving and saves it', async () => {
    api.previewMailTemplate.mockResolvedValue({ ok: true, data: PREVIEW });
    const savedEntry = template('ORDER_CONFIRMED', 'es-MX', {
      subject: 'Listo {order}',
      source: 'custom',
      version: 3,
      updatedAt: '2026-12-13T18:00:00.000Z',
      updatedByName: 'Ana Karen',
    });
    api.saveMailTemplate.mockResolvedValue({
      ok: true,
      data: { template: savedEntry },
    });
    await openEditor();
    const save = screen.getByRole('button', { name: e.save });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    const subject = screen.getByLabelText(e.subject.label);
    fireEvent.change(subject, { target: { value: 'Listo {order}' } });
    expect(screen.getByText(e.previewing)).toBeTruthy();
    await waitFor(() =>
      expect(frame().getAttribute('srcdoc')).toContain('Borrador')
    );
    expect(api.previewMailTemplate).toHaveBeenLastCalledWith(
      'ORDER_CONFIRMED',
      'es-MX',
      { subject: 'Listo {order}', heading: 'Gracias', paragraphs: ['Hola.'] }
    );
    expect(api.saveMailTemplate).not.toHaveBeenCalled();
    fireEvent.click(save);
    expect(
      await screen.findByText(/Guardamos «Pedido confirmado» en Español/)
    ).toBeTruthy();
    const [kind, locale, body, key] = api.saveMailTemplate.mock.calls[0];
    expect([kind, locale, body]).toEqual([
      'ORDER_CONFIRMED',
      'es-MX',
      { subject: 'Listo {order}', heading: 'Gracias', paragraphs: ['Hola.'] },
    ]);
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByText(/versión 3/)).toBeTruthy();
    expect(
      (screen.getByLabelText(e.subject.label) as HTMLInputElement).value
    ).toBe('Listo {order}');
  });

  it('says why the API refuses a draft, and why a save failed', async () => {
    api.previewMailTemplate.mockResolvedValue({
      ok: false,
      reason: 'TEMPLATE_TOKENS_INVALID',
    });
    api.saveMailTemplate.mockResolvedValue({
      ok: false,
      reason: 'offline',
    });
    await openEditor();
    fireEvent.change(screen.getByLabelText(e.heading.label), {
      target: { value: 'Hola {roles}' },
    });
    expect(
      (await screen.findByText(e.errors.TEMPLATE_TOKENS_INVALID)).getAttribute(
        'role'
      )
    ).toBe('alert');
    fireEvent.click(screen.getByRole('button', { name: e.save }));
    expect(await screen.findByText(e.errors.generic)).toBeTruthy();
  });

  it('puts a token where the person was typing, and keeps the order of the paragraphs', async () => {
    api.previewMailTemplate.mockResolvedValue({ ok: true, data: PREVIEW });
    await openEditor();
    const heading = screen.getByLabelText(e.heading.label) as HTMLInputElement;
    fireEvent.focus(heading);
    heading.setSelectionRange(0, 0);
    const nameChip = screen.getByRole('button', {
      name: `Insertar ${e.tokenNames.name}`,
    });
    fireEvent.mouseDown(nameChip);
    fireEvent.click(nameChip);
    expect(heading.value).toBe('{name}Gracias');
    fireEvent.click(screen.getByRole('button', { name: e.addParagraph }));
    const second = screen.getByLabelText('Párrafo 2') as HTMLTextAreaElement;
    fireEvent.change(second, { target: { value: 'Segundo' } });
    fireEvent.focus(second);
    second.setSelectionRange(7, 7);
    fireEvent.click(
      screen.getByRole('button', { name: `Insertar ${e.tokenNames.order}` })
    );
    expect(second.value).toBe('Segundo{order}');
    fireEvent.click(
      screen.getByRole('button', { name: 'Quitar el párrafo 1' })
    );
    expect(
      (screen.getByLabelText('Párrafo 1') as HTMLTextAreaElement).value
    ).toBe('Segundo{order}');
    expect(screen.queryByLabelText('Párrafo 2')).toBeNull();
  });

  it('stops offering a seventh paragraph', async () => {
    await openEditor();
    for (let added = 1; added < 6; added += 1) {
      fireEvent.click(screen.getByRole('button', { name: e.addParagraph }));
    }
    expect(screen.getByLabelText('Párrafo 6')).toBeTruthy();
    expect(screen.queryByRole('button', { name: e.addParagraph })).toBeNull();
  });

  it('edits only the welcome of the invitation and restores the original', async () => {
    api.previewMailTemplate.mockResolvedValue({ ok: true, data: PREVIEW });
    api.resetMailTemplate.mockResolvedValue({
      ok: true,
      data: {
        template: template('STAFF_INVITED', 'es-MX', { category: 'staff' }),
      },
    });
    await openEditor();
    fireEvent.click(
      within(list()).getByText(t.kinds.STAFF_INVITED).closest('button')!
    );
    expect(screen.queryByLabelText(e.subject.label)).toBeNull();
    const welcome = screen.getByLabelText(e.welcome.label);
    fireEvent.change(welcome, { target: { value: 'Hola, {roles}.' } });
    await waitFor(() =>
      expect(api.previewMailTemplate).toHaveBeenCalledWith(
        'STAFF_INVITED',
        'es-MX',
        { paragraphs: ['Hola, {roles}.'] }
      )
    );
    fireEvent.click(screen.getByRole('button', { name: e.reset }));
    expect(
      await screen.findByText(
        'Restauramos el texto original de «Invitación al personal» en Español.'
      )
    ).toBeTruthy();
    expect(api.resetMailTemplate).toHaveBeenCalledWith(
      'STAFF_INVITED',
      'es-MX'
    );
    expect(screen.getByText(t.source.default)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: e.dismiss }));
    expect(screen.queryByText(/Restauramos/)).toBeNull();
  });

  it('cannot restore words that are already the original, nor a refused one', async () => {
    api.resetMailTemplate.mockResolvedValue({
      ok: false,
      reason: 'TEMPLATE_LOCKED',
    });
    await openEditor();
    fireEvent.click(screen.getByLabelText(t.locales.en));
    expect(
      (screen.getByRole('button', { name: e.reset }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.click(screen.getByLabelText(t.locales['es-MX']));
    fireEvent.click(screen.getByRole('button', { name: e.reset }));
    expect(await screen.findByText(e.errors.TEMPLATE_LOCKED)).toBeTruthy();
  });

  it('forgets a preview that arrives after the draft went back to the saved words', async () => {
    type PreviewAnswer = Awaited<ReturnType<typeof api.previewMailTemplate>>;
    let answer = (value: PreviewAnswer): PreviewAnswer => value;
    api.previewMailTemplate.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = (value) => {
            resolve(value);
            return value;
          };
        })
    );
    await openEditor();
    const subject = screen.getByLabelText(e.subject.label);
    fireEvent.change(subject, { target: { value: 'Otro {order}' } });
    await waitFor(() => expect(api.previewMailTemplate).toHaveBeenCalled());
    fireEvent.change(subject, { target: { value: 'ORDER_CONFIRMED es-MX' } });
    answer({ ok: true, data: PREVIEW });
    await waitFor(() => expect(screen.queryByText(e.previewing)).toBeNull());
    expect(frame().getAttribute('srcdoc')).not.toContain('Borrador');
  });
});

describe('«Enviarme una prueba» (FC 102 F2, T1.3)', () => {
  const s2 = t.testSend;

  /** Opens a kind from the list. */
  const openKind = async (kind: keyof typeof t.kinds) => {
    show();
    await screen.findByRole('navigation', { name: t.list });
    fireEvent.click(within(list()).getByText(t.kinds[kind]).closest('button')!);
    await screen.findByRole('heading', { name: t.kinds[kind] });
  };

  it('sends a locked kind to the person’s own e-mail, waits while it goes and confirms it', async () => {
    type Queued = { ok: true; data: { code: 'TEST_MAIL_QUEUED' } };
    let queued!: (value: Queued) => void;
    api.testSendMailTemplate.mockImplementation(
      () =>
        new Promise((resolve) => {
          queued = resolve;
        })
    );
    await openKind('PASSWORD_RESET');
    const button = screen.getByRole('button', {
      name: s2.button,
      description: s2.hint,
    }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(api.testSendMailTemplate).toHaveBeenCalledWith(
      'PASSWORD_RESET',
      'es-MX'
    );
    expect(button.disabled).toBe(true);
    expect(
      await screen.findByText(
        `Enviando la prueba de «${t.kinds.PASSWORD_RESET}» en ${t.locales['es-MX']}…`
      )
    ).toBeTruthy();
    queued({ ok: true, data: { code: 'TEST_MAIL_QUEUED' } });
    expect(
      await screen.findByText(
        `La prueba de «${t.kinds.PASSWORD_RESET}» en ${t.locales['es-MX']} va en camino a tu correo; puede tardar unos minutos.`
      )
    ).toBeTruthy();
    expect(button.disabled).toBe(false);
  });

  it('says the five of the hour are spent, and any other refusal by its words', async () => {
    api.testSendMailTemplate.mockResolvedValueOnce({
      ok: false,
      reason: 'TEST_MAIL_RATE_LIMITED',
    });
    await openKind('ORDER_CONFIRMED');
    fireEvent.click(screen.getByRole('button', { name: s2.button }));
    expect(await screen.findByText(s2.limited)).toBeTruthy();
    api.testSendMailTemplate.mockResolvedValueOnce({
      ok: false,
      reason: 'rate_limited',
    });
    fireEvent.click(screen.getByRole('button', { name: s2.button }));
    expect(await screen.findByText(t.editor.errors.generic)).toBeTruthy();
  });
});
