// @vitest-environment jsdom
/**
 * FC 088 F2 evidence of the console of `/cuenta/campanas/` (T2.7): the health of the sending
 * domain with an error never shown as ok, the campaigns by cursor, the bilingual draft with guided
 * fields and the estimate of its audience, the writes only with `campaigns:write`, launch and
 * cancel in two steps with the button in flight marked busy, the key of idempotency of a retry and
 * of a new request, and the refusals by name.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import type { Campaign, Deliverability } from '@/lib/account/campaignTypes';
import type { CrmTag } from '@/lib/account/crmTypes';
import * as client from '@/lib/api/campaignsClient';
import * as crm from '@/lib/api/crmClient';
import { fill } from '@/lib/catalog/format';
import { AccountCampaignsConsole } from './AccountCampaignsConsole';

vi.mock('@/lib/api/campaignsClient');
vi.mock('@/lib/api/crmClient');

const api = vi.mocked(client);
const tags = vi.mocked(crm);
const words = getMessages('es-MX').account;
const t = words.campaigns;

const campaign = (patch: Partial<Campaign> = {}): Campaign => ({
  id: 3,
  name: 'Temporada',
  subjectEs: 'Asunto',
  bodyEs: 'Cuerpo del correo',
  subjectEn: 'Subject',
  bodyEn: 'Mail body text',
  ctaLabelEs: null,
  ctaLabelEn: null,
  ctaUrl: null,
  targetTagId: null,
  targetSegment: null,
  status: 'DRAFT',
  recipientCount: 0,
  sentCount: 0,
  failedCount: 0,
  skippedOptOutCount: 0,
  createdAt: '2026-12-04T18:00:00.000Z',
  launchedAt: null,
  ...patch,
});
const HEALTH: Deliverability = {
  domain: 'yekora.mx',
  ready: true,
  spf: { status: 'ok' },
  dkim: {
    status: 'ok',
    selectors: ['hostingermail-a', 'hostingermail-b', 'hostingermail-c'],
  },
  dmarc: { status: 'ok', policy: 'quarantine' },
};
const TAG: CrmTag = {
  id: 4,
  slug: 'mayoreo',
  name: 'Mayoreo',
  description: null,
  isActive: true,
  createdAt: '2026-12-01T18:00:00.000Z',
};
const page = <T,>(items: T[], nextCursor: string | null = null) => ({
  ok: true as const,
  data: { items, nextCursor, hasMore: nextCursor !== null, limit: 50 },
});
const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = (reason: client.CampaignFailure) => ({
  ok: false as const,
  reason,
});

function show(canWrite = true, locale: Locale = 'es-MX') {
  const texts = getMessages(locale).account;
  return render(
    <AccountCampaignsConsole
      texts={texts.campaigns}
      segments={texts.crm.segments}
      pager={texts.cursorPager}
      exampleLabel={texts.catalog.exampleLabel}
      locale={locale}
      canWrite={canWrite}
    />
  );
}

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const health = () =>
  within(
    screen.getByRole('heading', { name: t.deliverability.title })
      .parentElement as HTMLElement
  );
const fillDraft = () => {
  type(t.form.nameLabel, '  Temporada ');
  type(t.form.subjectEsLabel, 'Asunto');
  type(t.form.bodyEsLabel, 'Cuerpo del correo');
  type(t.form.subjectEnLabel, 'Subject');
  type(t.form.bodyEnLabel, 'Mail body text');
};
const saveButton = () =>
  screen.getByRole('button', { name: t.form.saveDraft }) as HTMLButtonElement;

beforeEach(() => {
  api.readDeliverability.mockResolvedValue(ok(HEALTH));
  api.listCampaigns.mockResolvedValue(
    page([
      campaign(),
      campaign({
        id: 4,
        name: 'Navidad',
        status: 'QUEUED',
        recipientCount: 10,
        sentCount: 6,
        skippedOptOutCount: 1,
        failedCount: 2,
      }),
      campaign({ id: 5, name: 'Otoño', status: 'COMPLETED' }),
    ])
  );
  tags.listCrmTags.mockResolvedValue(page([TAG]));
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the health of the sending domain (T2.4)', () => {
  it('says the domain is ready and each record is ok', async () => {
    show();
    expect(
      await screen.findByText(
        fill(t.deliverability.ready, { domain: 'yekora.mx' })
      )
    ).toBeTruthy();
    expect(health().getAllByText(t.deliverability.ok)).toHaveLength(3);
    expect(health().queryByText(t.deliverability.dmarcNoneNote)).toBeNull();
  });

  it('never shows an error as ok, and warns of a DMARC that only monitors', async () => {
    api.readDeliverability.mockResolvedValue(
      ok({
        ...HEALTH,
        ready: false,
        spf: { status: 'error' },
        dkim: { status: 'missing', selectors: [] },
        dmarc: { status: 'ok', policy: 'none' },
      })
    );
    show();
    expect(
      await screen.findByText(
        fill(t.deliverability.notReady, { domain: 'yekora.mx' })
      )
    ).toBeTruthy();
    expect(health().getByText(t.deliverability.error)).toBeTruthy();
    expect(health().getByText(t.deliverability.missing)).toBeTruthy();
    expect(health().getByText(t.deliverability.dmarcNoneNote)).toBeTruthy();
  });

  it('says why the diagnosis could not be read', async () => {
    api.readDeliverability.mockResolvedValue(no('timeout'));
    show();
    expect(await health().findByRole('alert')).toBeTruthy();
    expect(health().getByRole('alert').textContent).toBe(t.errors.timeout);
  });

  it('shows the wait, and ignores an answer that arrives after the console is gone', async () => {
    let answer: (
      value: Awaited<ReturnType<typeof api.readDeliverability>>
    ) => void = () => {};
    api.readDeliverability.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    let tagAnswer: (
      value: Awaited<ReturnType<typeof tags.listCrmTags>>
    ) => void = () => {};
    tags.listCrmTags.mockReturnValue(
      new Promise((resolve) => {
        tagAnswer = resolve;
      })
    );
    const view = show();
    expect(screen.getByText(t.deliverability.loading)).toBeTruthy();
    view.unmount();
    await act(async () => {
      answer(ok(HEALTH));
      tagAnswer(page([TAG]));
    });
  });
});

describe('the campaigns (T2.5)', () => {
  it('lists each campaign with its status and how far it went', async () => {
    show();
    const table = await screen.findByRole('table', { name: t.list.caption });
    const rows = within(table).getAllByRole('row');
    expect(rows[1].textContent).toContain(t.statuses.DRAFT);
    expect(rows[2].textContent).toContain(t.statuses.QUEUED);
    expect(rows[2].textContent).toContain('6 / 1 / 2');
    expect(rows[3].textContent).toContain(t.statuses.COMPLETED);
    // A draft can be launched or cancelled, one in sending only cancelled, a completed one neither.
    expect(
      within(rows[1]).getByRole('button', { name: t.list.launch })
    ).toBeTruthy();
    expect(
      within(rows[2]).queryByRole('button', { name: t.list.launch })
    ).toBeNull();
    expect(
      within(rows[2]).getByRole('button', { name: t.list.cancel })
    ).toBeTruthy();
    expect(within(rows[3]).queryAllByRole('button')).toHaveLength(0);
  });

  it('reads only, without campaigns:write: no form and no actions', async () => {
    show(false);
    const table = await screen.findByRole('table');
    expect(within(table).queryByText(t.list.actions)).toBeNull();
    expect(within(table).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('form', { name: t.form.title })).toBeNull();
  });

  it('says so when there are none, and why the list failed', async () => {
    api.listCampaigns.mockResolvedValue(page([]));
    show();
    expect(await screen.findByText(t.list.empty)).toBeTruthy();
    cleanup();
    api.listCampaigns.mockResolvedValue(no('SECOND_FACTOR_REQUIRED'));
    show();
    expect(
      await screen.findByText(t.errors.SECOND_FACTOR_REQUIRED)
    ).toBeTruthy();
    cleanup();
    // A failure the console has no words of its own for reads as the generic one.
    api.listCampaigns.mockResolvedValue(no('server'));
    show();
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
  });

  it('asks the next page by cursor', async () => {
    api.listCampaigns
      .mockResolvedValueOnce(page([campaign()], 'next'))
      .mockResolvedValue(page([campaign({ id: 9, name: 'Vieja' })]));
    show();
    await screen.findByRole('table');
    press(words.cursorPager.next);
    expect(await screen.findByText('Vieja')).toBeTruthy();
    expect(api.listCampaigns).toHaveBeenLastCalledWith({
      q: '',
      lang: 'es-MX',
      cursor: 'next',
    });
  });

  it('searches the campaigns on the server, and says when none hold the words (FC 105 F2)', async () => {
    show();
    await screen.findByRole('table');
    api.listCampaigns.mockResolvedValue(page([]));
    fireEvent.change(screen.getByLabelText(t.list.search.label), {
      target: { value: ' borrador ' },
    });
    await waitFor(() =>
      expect(api.listCampaigns).toHaveBeenLastCalledWith({
        q: 'borrador',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
    expect(await screen.findByText(t.list.search.noMatches)).toBeTruthy();
    expect(screen.queryByText(t.list.empty)).toBeNull();
  });

  it('reads the English words on the English page', async () => {
    show(true, 'en');
    expect(
      await screen.findByRole('table', {
        name: getMessages('en').account.campaigns.list.caption,
      })
    ).toBeTruthy();
  });
});

describe('the draft (T1.1, FC 050)', () => {
  it('guides every text field with its hint and example', async () => {
    show();
    await screen.findByRole('table');
    for (const name of ['name', 'subjectEs', 'bodyEn', 'ctaUrl'] as const) {
      const control = screen.getByLabelText(t.form[`${name}Label`]);
      const hint = document.getElementById(
        control.getAttribute('aria-describedby') as string
      );
      expect(hint?.textContent).toContain(t.form[`${name}Example`]);
    }
  });

  it('saves only a complete draft, trimmed, with the button only when its labels are given', async () => {
    api.createCampaign.mockResolvedValue(ok(campaign({ id: 7 })));
    show();
    await screen.findByRole('table');
    expect(saveButton().disabled).toBe(true);
    fillDraft();
    expect(saveButton().disabled).toBe(false);
    type(t.form.ctaUrlLabel, 'https://yekora.mx/catalogo/');
    expect(saveButton().disabled).toBe(true);
    type(t.form.ctaLabelEsLabel, 'Ver catálogo');
    type(t.form.ctaLabelEnLabel, 'Browse catalog');
    type(t.form.tagLabel, '4');
    type(t.form.segmentLabel, 'VIP');
    fireEvent.submit(screen.getByRole('form', { name: t.form.title }));
    expect(
      await screen.findByText(fill(t.form.saved, { name: 'Temporada' }))
    ).toBeTruthy();
    expect(api.createCampaign).toHaveBeenCalledWith(
      {
        name: 'Temporada',
        subjectEs: 'Asunto',
        bodyEs: 'Cuerpo del correo',
        subjectEn: 'Subject',
        bodyEn: 'Mail body text',
        ctaUrl: 'https://yekora.mx/catalogo/',
        ctaLabelEs: 'Ver catálogo',
        ctaLabelEn: 'Browse catalog',
        targetTagId: 4,
        targetSegment: 'VIP',
      },
      expect.any(String)
    );
    expect(
      (screen.getByLabelText(t.form.nameLabel) as HTMLInputElement).value
    ).toBe('');
    await waitFor(() => expect(api.listCampaigns).toHaveBeenCalledTimes(2));
  });

  it('refuses a link outside the store before asking', async () => {
    show();
    await screen.findByRole('table');
    fillDraft();
    type(t.form.ctaUrlLabel, 'https://example.com/');
    type(t.form.ctaLabelEsLabel, 'Ver');
    type(t.form.ctaLabelEnLabel, 'See');
    expect(saveButton().disabled).toBe(true);
    fireEvent.submit(screen.getByRole('form', { name: t.form.title }));
    expect(api.createCampaign).not.toHaveBeenCalled();
  });

  it('repeats a request without an answer with the same key, and a new one after an edit', async () => {
    api.createCampaign
      .mockResolvedValueOnce(no('offline'))
      .mockResolvedValueOnce(no('timeout'))
      .mockResolvedValue(no('CRM_TAG_NOT_FOUND'));
    show();
    await screen.findByRole('table');
    fillDraft();
    press(t.form.saveDraft);
    expect(await screen.findByText(t.errors.offline)).toBeTruthy();
    press(t.form.saveDraft);
    expect(await screen.findByText(t.errors.timeout)).toBeTruthy();
    const [first, second] = api.createCampaign.mock.calls.map(
      (call) => call[1]
    );
    expect(second).toBe(first);
    type(t.form.nameLabel, 'Temporada 2');
    press(t.form.saveDraft);
    expect(await screen.findByText(t.errors.CRM_TAG_NOT_FOUND)).toBeTruthy();
    expect(api.createCampaign.mock.calls[2][1]).not.toBe(first);
  });

  it('estimates the audience of the chosen tag and segment', async () => {
    api.previewAudience
      .mockResolvedValueOnce(ok({ eligibleCount: 12 }))
      .mockResolvedValue(no('PERMISSION_DENIED'));
    show();
    await screen.findByRole('option', { name: 'Mayoreo' });
    // FC 113 B6: who counts is said before anyone asks, so a zero is not read as a fault.
    expect(screen.getByText(t.form.audienceExplained)).toBeTruthy();
    press(t.form.previewAudience);
    expect(
      await screen.findByText(fill(t.form.audienceResult, { count: 12 }))
    ).toBeTruthy();
    expect(api.previewAudience).toHaveBeenCalledWith({
      targetTagId: null,
      targetSegment: null,
    });
    type(t.form.tagLabel, '4');
    type(t.form.segmentLabel, 'NEW');
    press(t.form.previewAudience);
    expect(await screen.findByText(t.errors.PERMISSION_DENIED)).toBeTruthy();
    expect(api.previewAudience).toHaveBeenLastCalledWith({
      targetTagId: 4,
      targetSegment: 'NEW',
    });
  });

  it('offers no tag when the tags cannot be read', async () => {
    tags.listCrmTags.mockResolvedValue({
      ok: false,
      reason: 'PERMISSION_DENIED',
    });
    show();
    await screen.findByRole('table');
    expect(
      within(screen.getByLabelText(t.form.tagLabel)).getAllByRole('option')
    ).toHaveLength(1);
  });
});

describe('launch and cancel in two steps (T1.2, T1.4)', () => {
  const draftRow = async () =>
    within(within(await screen.findByRole('table')).getAllByRole('row')[1]);

  it('asks first, and goes back without sending', async () => {
    show();
    const row = await draftRow();
    fireEvent.click(row.getByRole('button', { name: t.list.launch }));
    expect(
      row.getByText(fill(t.list.launchConfirm, { name: 'Temporada' }))
    ).toBeTruthy();
    fireEvent.click(row.getByRole('button', { name: t.list.keep }));
    expect(row.getByRole('button', { name: t.list.launch })).toBeTruthy();
    expect(api.actOnCampaign).not.toHaveBeenCalled();
  });

  it('launches on the second click, busy while in flight, and says for how many', async () => {
    let answer: (
      value: Awaited<ReturnType<typeof api.actOnCampaign>>
    ) => void = () => {};
    api.actOnCampaign.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    show();
    const row = await draftRow();
    fireEvent.click(row.getByRole('button', { name: t.list.launch }));
    fireEvent.click(row.getByRole('button', { name: t.list.launchConfirmYes }));
    const busy = row.getByRole('button', { name: t.list.working });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(
      row.getByText(fill(t.list.actingNotice, { name: 'Temporada' }))
    ).toBeTruthy();
    expect(api.actOnCampaign).toHaveBeenCalledWith(
      3,
      'launch',
      expect.any(String)
    );
    await act(async () => {
      answer(ok(campaign({ status: 'QUEUED', recipientCount: 42 })));
    });
    const launched = fill(t.list.launched, { name: 'Temporada', count: 42 });
    expect(screen.getByText(launched)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(launched)).toBeNull();
  });

  it('cancels on the second click', async () => {
    api.actOnCampaign.mockResolvedValue(ok(campaign({ status: 'CANCELLED' })));
    show();
    const row = await draftRow();
    fireEvent.click(row.getByRole('button', { name: t.list.cancel }));
    expect(
      row.getByText(fill(t.list.cancelConfirm, { name: 'Temporada' }))
    ).toBeTruthy();
    fireEvent.click(row.getByRole('button', { name: t.list.cancelConfirmYes }));
    expect(
      await screen.findByText(fill(t.list.cancelled, { name: 'Temporada' }))
    ).toBeTruthy();
    expect(api.actOnCampaign).toHaveBeenCalledWith(
      3,
      'cancel',
      expect.any(String)
    );
  });

  it('keeps the question open after a lost answer and repeats it with the same key', async () => {
    api.actOnCampaign
      .mockResolvedValueOnce(no('offline'))
      .mockResolvedValueOnce(no('CAMPAIGN_DAILY_QUOTA'))
      .mockResolvedValue(no('CAMPAIGN_STATUS_CONFLICT'));
    show();
    const row = await draftRow();
    fireEvent.click(row.getByRole('button', { name: t.list.launch }));
    fireEvent.click(row.getByRole('button', { name: t.list.launchConfirmYes }));
    expect(await row.findByText(t.errors.offline)).toBeTruthy();
    fireEvent.click(row.getByRole('button', { name: t.list.launchConfirmYes }));
    expect(await row.findByText(t.errors.CAMPAIGN_DAILY_QUOTA)).toBeTruthy();
    const [first, second] = api.actOnCampaign.mock.calls.map((call) => call[2]);
    expect(second).toBe(first);
    // A definitive refusal ends that request: going back and asking again is a new one.
    fireEvent.click(row.getByRole('button', { name: t.list.keep }));
    expect(row.getByText(t.errors.CAMPAIGN_DAILY_QUOTA)).toBeTruthy();
    fireEvent.click(row.getByRole('button', { name: t.list.cancel }));
    fireEvent.click(row.getByRole('button', { name: t.list.cancelConfirmYes }));
    expect(
      await row.findByText(t.errors.CAMPAIGN_STATUS_CONFLICT)
    ).toBeTruthy();
    expect(api.actOnCampaign.mock.calls[2][2]).not.toBe(first);
  });
});
