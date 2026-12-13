// @vitest-environment jsdom
/**
 * FC 102 F0 evidence of the mail panel (T2.1, T2.4): every kind of mail in the language chosen,
 * grouped by who reads it, with what may be rewritten in it or why it is locked, who saved its
 * words, and its preview in a sandboxed frame with its plain text beside it. It only reads.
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
    expect(screen.getByText(`{order} · ${t.required}`)).toBeTruthy();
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
