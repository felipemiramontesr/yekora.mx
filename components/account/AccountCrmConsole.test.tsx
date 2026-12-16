// @vitest-environment jsdom
/**
 * FC 087 F2 evidence of the console of `/cuenta/clientes/` (T2.7): the directory by cursor and
 * its filters, the 360° card with its notes by cursor, the tags, the writes only with `crm:write`,
 * the button in flight marked busy, the key of idempotency of a retry and of a new request, and
 * the refusals by name.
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
import type {
  CrmCustomer,
  CrmCustomerDetail,
  CrmTag,
} from '@/lib/account/crmTypes';
import * as client from '@/lib/api/crmClient';
import { fill } from '@/lib/catalog/format';
import { AccountCrmConsole } from './AccountCrmConsole';

vi.mock('@/lib/api/crmClient');

const api = vi.mocked(client);
const t = getMessages('es-MX').account.crm;
const ANA = 'c0000000-0000-4000-8000-000000000001';
const LUIS = 'c0000000-0000-4000-8000-000000000002';

const tag = (patch: Partial<CrmTag> = {}): CrmTag => ({
  id: 4,
  slug: 'mayoreo',
  name: 'Mayoreo',
  description: null,
  isActive: true,
  createdAt: '2026-12-01T18:00:00.000Z',
  ...patch,
});
const METRICS = {
  orderCount: 2,
  ltvMxnCents: 300000,
  avgTicketMxnCents: 150000,
  lastOrderAt: '2026-12-02T18:00:00.000Z',
  segment: 'REPEAT' as const,
};
const customer = (patch: Partial<CrmCustomer> = {}): CrmCustomer => ({
  id: ANA,
  email: 'ana@example.test',
  fullName: 'Ana Prueba',
  createdAt: '2026-12-01T18:00:00.000Z',
  marketingOptIn: true,
  metrics: METRICS,
  tags: [{ id: 4, slug: 'mayoreo', name: 'Mayoreo', isActive: true }],
  ...patch,
});
const card = (patch: Partial<CrmCustomerDetail> = {}): CrmCustomerDetail => ({
  id: ANA,
  email: 'ana@example.test',
  fullName: 'Ana Prueba',
  phone: '4921111111',
  preferredLocale: 'es-MX',
  createdAt: '2026-12-01T18:00:00.000Z',
  marketingOptIn: true,
  metrics: METRICS,
  tags: [{ id: 4, slug: 'mayoreo', name: 'Mayoreo', isActive: true }],
  recentOrders: [
    {
      orderNumber: 'YEK-2026-AB12CD34',
      status: 'PAID',
      fulfillment: 'DELIVERED',
      totalMxnCents: 150000,
      isTest: false,
      createdAt: '2026-12-02T18:00:00.000Z',
    },
    {
      orderNumber: 'YEK-2026-EF56GH78',
      status: 'CANCELLED',
      fulfillment: null,
      totalMxnCents: 90000,
      isTest: false,
      createdAt: '2026-11-20T18:00:00.000Z',
    },
  ],
  notes: {
    items: [
      {
        id: 7,
        body: 'Prefiere DHL',
        authorName: 'Staff Uno',
        createdAt: '2026-12-02T18:00:00.000Z',
      },
    ],
    nextCursor: null,
    hasMore: false,
    limit: 20,
  },
  ...patch,
});
const page = <T,>(items: T[], nextCursor: string | null = null) => ({
  ok: true as const,
  data: { items, nextCursor, hasMore: nextCursor !== null, limit: 50 },
});
const ok = <T,>(data: T) => ({ ok: true as const, data });
const no = (reason: client.CrmFailure) => ({ ok: false as const, reason });
const tagsOf = (customerId: string, tags: CrmCustomer['tags']) =>
  ok({ customerId, tags });

function show(canWrite = true, locale: Locale = 'es-MX') {
  const words = getMessages(locale).account;
  return render(
    <AccountCrmConsole
      texts={words.crm}
      pager={words.cursorPager}
      statuses={words.statuses}
      exampleLabel={words.catalog.exampleLabel}
      locale={locale}
      canWrite={canWrite}
    />
  );
}

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** The open card: the section under its heading, without the hidden directory. */
const cardArea = () =>
  within(
    screen.getByRole('heading', {
      name: fill(t.detail.title, { name: 'Ana Prueba' }),
    }).parentElement as HTMLElement
  );
const typeNote = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: t.detail.noteLabel }), {
    target: { value },
  });
const openCard = async () => {
  show();
  fireEvent.click(
    await screen.findByRole('button', { name: `${t.table.open}: Ana Prueba` })
  );
  await screen.findByText(fill(t.detail.title, { name: 'Ana Prueba' }));
};

beforeEach(() => {
  api.listCustomers.mockResolvedValue(
    page([
      customer(),
      customer({ id: LUIS, fullName: 'Luis', marketingOptIn: false, tags: [] }),
    ])
  );
  api.listCrmTags.mockResolvedValue(
    page([tag(), tag({ id: 5, slug: 'b2b', name: 'B2B' })])
  );
  api.readCustomer.mockResolvedValue(ok(card()));
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the directory (T2.1, T2.5)', () => {
  it('lists each customer with its segment, value, consent and tags', async () => {
    show();
    const table = await screen.findByRole('table', { name: t.table.caption });
    const rows = within(table).getAllByRole('row');
    expect(rows[1].textContent).toContain('Ana Prueba · ana@example.test');
    expect(rows[1].textContent).toContain(t.segments.REPEAT);
    expect(rows[1].textContent).toContain('$3,000.00');
    expect(rows[1].textContent).toContain(t.optInStatus.yes);
    expect(rows[1].textContent).toContain('Mayoreo');
    expect(rows[2].textContent).toContain(t.optInStatus.no);
    expect(rows[2].textContent).toContain('—');
  });

  it('says so when nothing matches, and why a list failed', async () => {
    api.listCustomers.mockResolvedValue(page([]));
    show();
    expect(await screen.findByText(t.table.empty)).toBeTruthy();
    cleanup();
    api.listCustomers.mockResolvedValue(no('SECOND_FACTOR_REQUIRED'));
    show();
    expect((await screen.findByRole('alert')).textContent).toBe(
      t.errors.SECOND_FACTOR_REQUIRED
    );
  });

  it('searches on the server any word a row shows, and says when none hold them (FC 105 F2)', async () => {
    show();
    await screen.findByRole('table');
    api.listCustomers.mockResolvedValue(page([]));
    type(t.table.search.label, '  recurrente ');
    await waitFor(() =>
      expect(api.listCustomers).toHaveBeenLastCalledWith({
        q: 'recurrente',
        lang: 'es-MX',
        tagSlug: undefined,
        marketingOptIn: undefined,
        cursor: undefined,
      })
    );
    expect(await screen.findByText(t.table.search.noMatches)).toBeTruthy();
    expect(screen.queryByText(t.table.empty)).toBeNull();
    // Emptied, the box stays and the whole directory comes back.
    type(t.table.search.label, '');
    await waitFor(() =>
      expect(api.listCustomers).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: undefined })
      )
    );
    expect(await screen.findByText(t.table.empty)).toBeTruthy();
    expect(screen.getByLabelText(t.table.search.label)).toBeTruthy();
  });

  it('applies a tag and the consent, and clears them', async () => {
    show();
    await screen.findByRole('table');
    type(t.filters.tagLabel, 'b2b');
    fireEvent.click(screen.getByLabelText(t.filters.optInNo));
    press(t.filters.apply);
    await waitFor(() =>
      expect(api.listCustomers).toHaveBeenLastCalledWith({
        q: undefined,
        lang: 'es-MX',
        tagSlug: 'b2b',
        marketingOptIn: false,
        cursor: undefined,
      })
    );
    fireEvent.click(screen.getByLabelText(t.filters.optInYes));
    press(t.filters.apply);
    await waitFor(() =>
      expect(api.listCustomers).toHaveBeenLastCalledWith(
        expect.objectContaining({ marketingOptIn: true })
      )
    );
    fireEvent.click(screen.getByLabelText(t.filters.optInAll));
    press(t.filters.clear);
    await waitFor(() =>
      expect(api.listCustomers).toHaveBeenLastCalledWith({
        q: undefined,
        lang: 'es-MX',
        tagSlug: undefined,
        marketingOptIn: undefined,
        cursor: undefined,
      })
    );
  });

  it('bounds the directory by paid orders and LTV, and refuses a range before asking (FC 105 F3b, T1.5)', async () => {
    show();
    await screen.findByRole('table');
    const end = (legend: string, label: string, value: string) =>
      fireEvent.change(
        within(screen.getByRole('group', { name: legend })).getByLabelText(
          label
        ),
        { target: { value } }
      );
    const calls = () => api.listCustomers.mock.calls.length;
    end(t.filters.ordersLegend, t.filters.min, '5');
    end(t.filters.ordersLegend, t.filters.max, '2');
    let before = calls();
    press(t.filters.apply);
    // Both ends of the range are marked with why.
    expect(await screen.findAllByText(t.filters.ordersInvalid)).toHaveLength(2);
    expect(calls()).toBe(before);
    end(t.filters.ordersLegend, t.filters.max, '');
    end(t.filters.ltvLegend, t.filters.min, '1,500.505');
    press(t.filters.apply);
    expect(await screen.findAllByText(t.filters.ltvInvalid)).toHaveLength(2);
    expect(screen.queryAllByText(t.filters.ordersInvalid)).toHaveLength(0);
    expect(calls()).toBe(before);
    end(t.filters.ltvLegend, t.filters.min, '');
    end(t.filters.ltvLegend, t.filters.max, '$1,500.50');
    press(t.filters.apply);
    await waitFor(() =>
      expect(api.listCustomers).toHaveBeenLastCalledWith(
        expect.objectContaining({
          minOrders: 5,
          maxOrders: undefined,
          minLtvMxnCents: undefined,
          maxLtvMxnCents: 150_050,
        })
      )
    );
    expect(screen.queryAllByText(t.filters.ltvInvalid)).toHaveLength(0);
    end(t.filters.ordersLegend, t.filters.min, 'tres');
    before = calls();
    press(t.filters.apply);
    // Both ends of the range are marked with why.
    expect(await screen.findAllByText(t.filters.ordersInvalid)).toHaveLength(2);
    expect(calls()).toBe(before);
    press(t.filters.clear);
    await waitFor(() =>
      expect(api.listCustomers).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ minOrders: 5 })
      )
    );
    expect(screen.queryAllByText(t.filters.ordersInvalid)).toHaveLength(0);
  });

  it('goes back to the first page when a cursor is no longer valid', async () => {
    api.listCustomers
      .mockResolvedValueOnce(page([customer()], 'next'))
      .mockResolvedValueOnce(no('INVALID_CURSOR'))
      .mockResolvedValue(page([customer()]));
    show();
    await screen.findByRole('table');
    press(getMessages('es-MX').account.cursorPager.next);
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
    await waitFor(() =>
      expect(api.listCustomers).toHaveBeenLastCalledWith(
        expect.objectContaining({ cursor: undefined })
      )
    );
  });

  it('reads the English words on the English page', async () => {
    show(true, 'en');
    expect(
      await screen.findByRole('table', {
        name: getMessages('en').account.crm.table.caption,
      })
    ).toBeTruthy();
  });

  it('keeps the active tags it was asked for once the console is gone', async () => {
    let answer: (
      value: Awaited<ReturnType<typeof api.listCrmTags>>
    ) => void = () => {};
    api.listCrmTags.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    show();
    cleanup();
    await act(async () => answer(page([tag()])));
    expect(api.listCrmTags).toHaveBeenCalledTimes(1);
  });
});

describe('the card of a customer', () => {
  it('shows who they are, their value, tags, notes and orders, and goes back with the filters kept', async () => {
    await openCard();
    expect(screen.getByText('4921111111')).toBeTruthy();
    expect(cardArea().getByText(t.optInStatus.yes)).toBeTruthy();
    expect(screen.getByText('Prefiere DHL')).toBeTruthy();
    expect(screen.getByText(/Staff Uno · /)).toBeTruthy();
    expect(
      screen.getByText(/YEK-2026-AB12CD34 · Entregado · \$1,500\.00/)
    ).toBeTruthy();
    expect(
      screen.getByText(/YEK-2026-EF56GH78 · Cancelado · \$900\.00/)
    ).toBeTruthy();
    press(t.detail.back);
    expect(await screen.findByRole('table')).toBeTruthy();
    expect(api.listCustomers).toHaveBeenCalledTimes(1);
  });

  it('says what is missing: no phone, no purchase, no consent, no tags, notes or orders', async () => {
    api.readCustomer.mockResolvedValue(
      ok(
        card({
          phone: null,
          marketingOptIn: false,
          metrics: {
            ...METRICS,
            lastOrderAt: null,
            orderCount: 0,
            segment: 'PROSPECT',
          },
          tags: [],
          recentOrders: [],
          notes: { items: [], nextCursor: null, hasMore: false, limit: 20 },
        })
      )
    );
    await openCard();
    for (const text of [
      t.detail.phoneEmpty,
      t.detail.neverOrdered,
      t.optInStatus.no,
      t.detail.noTags,
      t.detail.noNotes,
      t.detail.noOrders,
    ]) {
      expect(cardArea().getByText(text)).toBeTruthy();
    }
  });

  it('refuses a card that is not a customer by name, and opens another tab', async () => {
    api.readCustomer.mockResolvedValue(no('CUSTOMER_NOT_FOUND'));
    show();
    fireEvent.click(
      await screen.findByRole('button', { name: `${t.table.open}: Ana Prueba` })
    );
    expect(await screen.findByText(t.errors.CUSTOMER_NOT_FOUND)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.tags }));
    expect(await screen.findByText(t.tags.title)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: t.tabs.customers }));
    expect(await screen.findByRole('table')).toBeTruthy();
  });

  it('pages its notes and goes back to the first when their cursor is no longer valid', async () => {
    api.readCustomer
      .mockResolvedValueOnce(
        ok(
          card({ notes: { ...card().notes, nextCursor: 'n2', hasMore: true } })
        )
      )
      .mockResolvedValueOnce(no('INVALID_CURSOR'))
      .mockResolvedValue(ok(card()));
    await openCard();
    press(getMessages('es-MX').account.cursorPager.next);
    await waitFor(() =>
      expect(api.readCustomer).toHaveBeenLastCalledWith(ANA, undefined)
    );
    expect(api.readCustomer).toHaveBeenCalledWith(ANA, 'n2');
  });

  it('drops an answer that arrives once the card is gone', async () => {
    let answer: (
      value: Awaited<ReturnType<typeof api.readCustomer>>
    ) => void = () => {};
    api.readCustomer.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    show();
    fireEvent.click(
      await screen.findByRole('button', { name: `${t.table.open}: Ana Prueba` })
    );
    expect(await screen.findByText(t.table.loading)).toBeTruthy();
    press(t.detail.back);
    await act(async () => answer(ok(card())));
    expect(
      screen.queryByText(fill(t.detail.title, { name: 'Ana Prueba' }))
    ).toBeNull();
  });

  it('offers no writes without crm:write', async () => {
    show(false);
    fireEvent.click(
      await screen.findByRole('button', { name: `${t.table.open}: Ana Prueba` })
    );
    await screen.findByText('Prefiere DHL');
    expect(
      screen.queryByRole('textbox', { name: t.detail.noteLabel })
    ).toBeNull();
    expect(screen.queryByLabelText(t.detail.assignTagLabel)).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: fill(t.detail.removeTag, { name: 'Mayoreo' }),
      })
    ).toBeNull();
  });
});

describe('the tags of a customer (T1.2)', () => {
  it('gives the tag chosen among those it lacks, busy while it waits', async () => {
    api.readCustomer
      .mockResolvedValueOnce(ok(card({ tags: [] })))
      .mockResolvedValue(ok(card()));
    let answer: (
      value: Awaited<ReturnType<typeof api.assignCustomerTag>>
    ) => void = () => {};
    api.assignCustomerTag.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    await openCard();
    type(t.detail.assignTagLabel, '5');
    press(t.detail.assignTagButton);
    const busy = screen.getByRole('button', { name: t.detail.working });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(
      screen.getByText(fill(t.detail.savingNotice, { name: 'Ana Prueba' }))
    ).toBeTruthy();
    await act(async () => answer(tagsOf(ANA, [])));
    const given = fill(t.detail.tagAssigned, {
      name: 'Ana Prueba',
      tag: 'B2B',
    });
    expect(await screen.findByText(given)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(given)).toBeNull();
    expect(api.assignCustomerTag).toHaveBeenCalledWith(
      ANA,
      5,
      expect.stringMatching(/^[0-9a-f-]{36}$/)
    );
  });

  it('offers only the active tags the customer lacks, none when it has them all', async () => {
    api.readCustomer.mockResolvedValue(
      ok(
        card({
          tags: [
            { id: 4, slug: 'mayoreo', name: 'Mayoreo', isActive: true },
            { id: 5, slug: 'b2b', name: 'B2B', isActive: false },
          ],
        })
      )
    );
    await openCard();
    expect(screen.getByText(`B2B (${t.tags.inactive})`)).toBeTruthy();
    expect(screen.queryByLabelText(t.detail.assignTagLabel)).toBeNull();
  });

  it('repeats the key only for what got no answer, and refuses a tag it already has', async () => {
    api.readCustomer.mockResolvedValue(ok(card({ tags: [] })));
    api.assignCustomerTag
      .mockResolvedValueOnce(no('timeout'))
      .mockResolvedValueOnce(no('CRM_TAG_ALREADY_ASSIGNED'))
      .mockResolvedValue(no('offline'));
    await openCard();
    press(t.detail.assignTagButton);
    expect(await screen.findByText(t.errors.timeout)).toBeTruthy();
    press(t.detail.assignTagButton);
    expect(
      await screen.findByText(t.errors.CRM_TAG_ALREADY_ASSIGNED)
    ).toBeTruthy();
    const keyOf = (call: number) => api.assignCustomerTag.mock.calls[call][2];
    expect(keyOf(1)).toBe(keyOf(0));
    type(t.detail.assignTagLabel, '5');
    press(t.detail.assignTagButton);
    await waitFor(() => expect(api.assignCustomerTag).toHaveBeenCalledTimes(3));
    expect(keyOf(2)).not.toBe(keyOf(1));
    expect(api.assignCustomerTag.mock.calls[0][1]).toBe(4);
  });

  it('takes a tag off with its own button, and says why not', async () => {
    api.removeCustomerTag
      .mockResolvedValueOnce(no('CUSTOMER_TAG_LINK_NOT_FOUND'))
      .mockResolvedValue(tagsOf(ANA, []));
    await openCard();
    const remove = fill(t.detail.removeTag, { name: 'Mayoreo' });
    press(remove);
    expect(
      await screen.findByText(t.errors.CUSTOMER_TAG_LINK_NOT_FOUND)
    ).toBeTruthy();
    press(remove);
    expect(
      await screen.findByText(
        fill(t.detail.tagRemoved, { name: 'Ana Prueba', tag: 'Mayoreo' })
      )
    ).toBeTruthy();
    expect(api.removeCustomerTag).toHaveBeenLastCalledWith(
      ANA,
      4,
      expect.any(String)
    );
  });
});

describe('the notes (T1.3)', () => {
  it('saves a note of 3 characters or more, trimmed, and empties the form', async () => {
    api.addCustomerNote
      .mockResolvedValueOnce(no('CRM_PAYLOAD_INVALID'))
      .mockResolvedValue(
        ok({
          id: 8,
          body: 'Llamar',
          authorName: 'X',
          createdAt: '2026-12-03T18:00:00.000Z',
        })
      );
    await openCard();
    const save = () =>
      screen.getByRole('button', {
        name: t.detail.addNote,
      }) as HTMLButtonElement;
    typeNote(' ok ');
    expect(save().disabled).toBe(true);
    typeNote('  Llamar  ');
    press(t.detail.addNote);
    expect(await screen.findByText(t.errors.CRM_PAYLOAD_INVALID)).toBeTruthy();
    press(t.detail.addNote);
    expect(
      await screen.findByText(fill(t.detail.noteSaved, { name: 'Ana Prueba' }))
    ).toBeTruthy();
    expect(api.addCustomerNote).toHaveBeenLastCalledWith(
      ANA,
      'Llamar',
      expect.any(String)
    );
    expect(
      (
        screen.getByRole('textbox', {
          name: t.detail.noteLabel,
        }) as HTMLTextAreaElement
      ).value
    ).toBe('');
  });
});

describe('the tags (T1.1, T1.4)', () => {
  const openTags = async (canWrite = true) => {
    show(canWrite);
    fireEvent.click(await screen.findByRole('tab', { name: t.tabs.tags }));
    await screen.findByText(t.tags.title);
  };

  it('lists each tag with its slug, state and description', async () => {
    api.listCrmTags.mockResolvedValue(
      page([
        tag({ description: 'Clientes de mayoreo' }),
        tag({ id: 5, slug: 'b2b', name: 'B2B', isActive: false }),
      ])
    );
    await openTags();
    expect(
      await screen.findByText(`Mayoreo · mayoreo · ${t.tags.active}`)
    ).toBeTruthy();
    expect(screen.getByText('Clientes de mayoreo')).toBeTruthy();
    expect(screen.getByText(`B2B · b2b · ${t.tags.inactive}`)).toBeTruthy();
    expect(screen.getByRole('button', { name: t.tags.activate })).toBeTruthy();
  });

  it('searches the tags on the server, and says when none hold the words (FC 105 F2)', async () => {
    await openTags();
    api.listCrmTags.mockResolvedValue(page([]));
    type(t.tags.search.label, 'inactiva');
    await waitFor(() =>
      expect(api.listCrmTags).toHaveBeenLastCalledWith({
        q: 'inactiva',
        lang: 'es-MX',
        cursor: undefined,
      })
    );
    expect(await screen.findByText(t.tags.search.noMatches)).toBeTruthy();
    expect(screen.queryByText(t.tags.empty)).toBeNull();
  });

  it('creates a tag only with a valid slug and name, its description when given', async () => {
    api.createCrmTag
      .mockResolvedValueOnce(no('CRM_TAG_SLUG_EXISTS'))
      .mockResolvedValue(ok(tag()));
    await openTags();
    const create = () =>
      screen.getByRole('button', { name: t.tags.create }) as HTMLButtonElement;
    type(t.tags.slugLabel, 'Con Espacio');
    type(t.tags.nameLabel, 'Mayoreo');
    expect(create().disabled).toBe(true);
    type(t.tags.slugLabel, 'mayoreo');
    press(t.tags.create);
    expect(await screen.findByText(t.errors.CRM_TAG_SLUG_EXISTS)).toBeTruthy();
    expect(api.createCrmTag).toHaveBeenLastCalledWith(
      { slug: 'mayoreo', name: 'Mayoreo' },
      expect.any(String)
    );
    type(t.tags.descriptionLabel, '  Ventas B2B ');
    press(t.tags.create);
    expect(
      await screen.findByText(fill(t.tags.created, { name: 'Mayoreo' }))
    ).toBeTruthy();
    expect(api.createCrmTag).toHaveBeenLastCalledWith(
      { slug: 'mayoreo', name: 'Mayoreo', description: 'Ventas B2B' },
      expect.any(String)
    );
    // The active tags are asked for again, for the pickers.
    await waitFor(() =>
      expect(api.listCrmTags).toHaveBeenCalledWith({
        activeOnly: true,
        limit: 100,
      })
    );
    expect(
      (screen.getByLabelText(t.tags.slugLabel) as HTMLInputElement).value
    ).toBe('');
  });

  it('retires and reactivates a tag, and says why not', async () => {
    api.listCrmTags.mockResolvedValue(
      page([tag(), tag({ id: 5, slug: 'b2b', name: 'B2B', isActive: false })])
    );
    api.patchCrmTag
      .mockResolvedValueOnce(no('PERMISSION_DENIED'))
      .mockResolvedValue(ok(tag({ isActive: false })));
    await openTags();
    const deactivate = async () =>
      fireEvent.click(
        (await screen.findAllByRole('button', { name: t.tags.deactivate }))[0]
      );
    await deactivate();
    expect(await screen.findByText(t.errors.PERMISSION_DENIED)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(t.errors.PERMISSION_DENIED)).toBeNull();
    await deactivate();
    expect(
      await screen.findByText(fill(t.tags.deactivated, { name: 'Mayoreo' }))
    ).toBeTruthy();
    expect(api.patchCrmTag).toHaveBeenLastCalledWith(
      4,
      { isActive: false },
      expect.any(String)
    );
    fireEvent.click(
      (await screen.findAllByRole('button', { name: t.tags.activate }))[0]
    );
    expect(
      await screen.findByText(fill(t.tags.activated, { name: 'B2B' }))
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(
      screen.queryByText(fill(t.tags.activated, { name: 'B2B' }))
    ).toBeNull();
  });

  it('offers no writes without crm:write, and reads a failure of the server as generic', async () => {
    api.listCrmTags.mockResolvedValue(no('server'));
    await openTags(false);
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
    expect(screen.queryByLabelText(t.tags.slugLabel)).toBeNull();
  });

  it('says so when there is no tag yet', async () => {
    api.listCrmTags.mockResolvedValue(page([]));
    await openTags();
    expect(await screen.findByText(t.tags.empty)).toBeTruthy();
  });
});
