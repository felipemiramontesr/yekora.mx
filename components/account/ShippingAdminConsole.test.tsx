// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type Locale } from '@/app/i18n';
import { fill } from '@/lib/catalog/format';
import type { ShippingAdminView } from '@/lib/account/shippingAdminTypes';
import {
  readShippingAdmin,
  saveShippingConfig,
  saveShippingRules,
  saveShippingWeightRules,
} from '@/lib/api/shippingAdminClient';
import { ShippingAdminConsole } from './ShippingAdminConsole';

vi.mock('@/lib/api/shippingAdminClient', () => ({
  readShippingAdmin: vi.fn(),
  saveShippingConfig: vi.fn(),
  saveShippingRules: vi.fn(),
  saveShippingWeightRules: vi.fn(),
}));

const api = {
  read: vi.mocked(readShippingAdmin),
  config: vi.mocked(saveShippingConfig),
  rules: vi.mocked(saveShippingRules),
  weight: vi.mocked(saveShippingWeightRules),
};

const t = getMessages('es-MX').account.shipping;

const view = (
  overrides: Partial<ShippingAdminView['config']> = {}
): ShippingAdminView => ({
  config: {
    strategyId: 2,
    isFreeShippingActive: false,
    freeShippingThresholdMxnCents: null,
    ...overrides,
  },
  strategies: [
    {
      id: 1,
      code: 'FLAT_RATE',
      nameEs: 'Tarifa fija',
      nameEn: 'Flat rate',
      administrable: false,
    },
    {
      id: 2,
      code: 'ZONE_RATE',
      nameEs: 'Tarifa por estado',
      nameEn: 'Rate by state',
      administrable: true,
    },
  ],
  classes: [],
  zones: [
    { id: 1, code: 'AGU', nameEs: 'Aguascalientes', nameEn: 'Aguascalientes' },
    { id: 7, code: 'CMX', nameEs: 'Ciudad de México', nameEn: 'Mexico City' },
  ],
  rules: [
    { zoneId: 1, rateMxnCents: 15000 },
    { zoneId: 7, rateMxnCents: 9950 },
  ],
});

/** What the console says once both rates are saved. */
const RATES_SAVED =
  'Listo. Quedaron guardadas las tarifas de envío de los 2 estados.';

const ok = (data: ShippingAdminView) => ({ ok: true as const, data });
const no = (reason: string) => ({ ok: false as const, reason }) as never;

const open = async (locale: Locale = 'es-MX', data = view()) => {
  api.read.mockResolvedValue(ok(data));
  render(
    <ShippingAdminConsole
      texts={getMessages(locale).account.shipping}
      locale={locale}
    />
  );
  await screen.findByText(getMessages(locale).account.shipping.strategyTitle);
};

const rate = (state: string) =>
  screen.getByLabelText(`Tarifa de envío a ${state}`) as HTMLInputElement;

beforeEach(() => {
  api.config.mockResolvedValue(ok(view()));
  api.rules.mockResolvedValue(ok(view()));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('shipping console (FC 061 F1)', () => {
  it('shows the loading text, then the active strategy, the free-shipping form and a rate for each state', async () => {
    api.read.mockReturnValue(new Promise(() => undefined));
    render(<ShippingAdminConsole texts={t} locale="es-MX" />);
    expect(screen.getByText(t.loading)).toBeTruthy();
    cleanup();
    await open();
    expect(
      screen.getByText('Estrategia activa: Tarifa por estado.')
    ).toBeTruthy();
    expect(rate('Aguascalientes').value).toBe('150.00');
    expect(rate('Ciudad de México').value).toBe('99.50');
    expect(screen.queryByLabelText(t.freeThreshold)).toBeNull();
  });

  it('names the states and the strategy in English', async () => {
    await open('en');
    expect(screen.getByText('Active strategy: Rate by state.')).toBeTruthy();
    expect(screen.getByLabelText('Shipping rate to Mexico City')).toBeTruthy();
  });

  it('says what failed when the first read is refused, and never shows the forms', async () => {
    api.read.mockResolvedValue(no('PERMISSION_DENIED'));
    render(<ShippingAdminConsole texts={t} locale="es-MX" />);
    expect(await screen.findByText(t.errors.PERMISSION_DENIED)).toBeTruthy();
    expect(screen.queryByText(t.ratesTitle)).toBeNull();
  });

  it('shows the threshold of free shipping already on, in pesos', async () => {
    await open(
      'es-MX',
      view({
        isFreeShippingActive: true,
        freeShippingThresholdMxnCents: 150000,
      })
    );
    expect(
      (screen.getByLabelText(t.freeThreshold) as HTMLInputElement).value
    ).toBe('1500.00');
  });

  it('CONFIG_MUTATION_APPLIED_200 · saves free shipping with its threshold in cents and confirms', async () => {
    await open();
    fireEvent.click(screen.getByLabelText(t.freeToggle));
    fireEvent.change(screen.getByLabelText(t.freeThreshold), {
      target: { value: ' 1500.5 ' },
    });
    api.config.mockResolvedValue(
      ok(
        view({
          isFreeShippingActive: true,
          freeShippingThresholdMxnCents: 150050,
        })
      )
    );
    fireEvent.click(screen.getByRole('button', { name: t.saveFree }));
    await screen.findByText(
      'Listo. El envío gratis quedó activo para compras desde $1,500.50 MXN.'
    );
    expect(api.config).toHaveBeenCalledWith({
      strategyId: 2,
      isFreeShippingActive: true,
      freeShippingThresholdMxnCents: 150050,
    });
    expect(
      (screen.getByLabelText(t.freeThreshold) as HTMLInputElement).value
    ).toBe('1500.50');
  });

  it('turns free shipping off with a null threshold', async () => {
    await open(
      'es-MX',
      view({
        isFreeShippingActive: true,
        freeShippingThresholdMxnCents: 150000,
      })
    );
    fireEvent.click(screen.getByLabelText(t.freeToggle));
    fireEvent.click(screen.getByRole('button', { name: t.saveFree }));
    await screen.findByText(t.savedFreeOff);
    expect(api.config).toHaveBeenCalledWith({
      strategyId: 2,
      isFreeShippingActive: false,
      freeShippingThresholdMxnCents: null,
    });
  });

  it.each(['', '0', '0.00', 'abc', '-5', '1,5', '1.234', '100000.01'])(
    'refuses the threshold %j without calling the API',
    async (typed) => {
      await open();
      fireEvent.click(screen.getByLabelText(t.freeToggle));
      fireEvent.change(screen.getByLabelText(t.freeThreshold), {
        target: { value: typed },
      });
      fireEvent.click(screen.getByRole('button', { name: t.saveFree }));
      expect(await screen.findByText(t.invalidAmount)).toBeTruthy();
      expect(api.config).not.toHaveBeenCalled();
    }
  );

  it('RULE_MUTATION_ADMITTED_200 · saves one rate for each state, in cents, and shows the saved view', async () => {
    await open();
    fireEvent.change(rate('Aguascalientes'), { target: { value: '120' } });
    fireEvent.change(rate('Ciudad de México'), { target: { value: '0' } });
    api.rules.mockResolvedValue(
      ok({
        ...view(),
        rules: [
          { zoneId: 1, rateMxnCents: 12000 },
          { zoneId: 7, rateMxnCents: 0 },
        ],
      })
    );
    fireEvent.click(screen.getByRole('button', { name: t.saveRates }));
    await screen.findByText(RATES_SAVED);
    expect(api.rules).toHaveBeenCalledWith({
      rules: [
        { zoneId: 1, rateMxnCents: 12000 },
        { zoneId: 7, rateMxnCents: 0 },
      ],
    });
    expect(rate('Aguascalientes').value).toBe('120.00');
    expect(rate('Ciudad de México').value).toBe('0.00');
  });

  it.each(['', 'abc', '-1', '10.555', '100001'])(
    'RULE_MUTATION_REJECTED_400 · refuses the rate %j in the browser, before the API',
    async (typed) => {
      await open();
      fireEvent.change(rate('Aguascalientes'), { target: { value: typed } });
      fireEvent.click(screen.getByRole('button', { name: t.saveRates }));
      expect(await screen.findByText(t.invalidAmount)).toBeTruthy();
      expect(api.rules).not.toHaveBeenCalled();
    }
  );

  it('names the refusal of a write by its code, and an unknown one generically', async () => {
    await open();
    api.rules.mockResolvedValueOnce(no('SHIPPING_ZONE_UNKNOWN'));
    fireEvent.click(screen.getByRole('button', { name: t.saveRates }));
    expect(
      await screen.findByText(t.errors.SHIPPING_ZONE_UNKNOWN)
    ).toBeTruthy();
    api.config.mockResolvedValueOnce(no('weird'));
    fireEvent.click(screen.getByRole('button', { name: t.saveFree }));
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
  });

  it('blocks the buttons while a write runs', async () => {
    await open();
    const pending = Promise.withResolvers<ReturnType<typeof ok>>();
    api.rules.mockReturnValue(pending.promise);
    fireEvent.click(screen.getByRole('button', { name: t.saveRates }));
    await waitFor(() =>
      // The strategy, free shipping, the rates by state and the weight brackets.
      expect(screen.getAllByRole('button', { name: t.saving })).toHaveLength(4)
    );
    expect(
      screen.getByText('Guardando las tarifas de 2 estados…')
    ).toBeTruthy();
    pending.resolve(ok(view()));
    await screen.findByText(RATES_SAVED);
    fireEvent.click(screen.getByRole('button', { name: t.dismiss }));
    expect(screen.queryByText(RATES_SAVED)).toBeNull();
  });

  it('leaves a state without a rate empty, and refuses to save until it has one', async () => {
    const data = view();
    data.rules = [{ zoneId: 1, rateMxnCents: 15000 }];
    await open('es-MX', data);
    expect(rate('Ciudad de México').value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: t.saveRates }));
    expect(await screen.findByText(t.invalidAmount)).toBeTruthy();
    expect(api.rules).not.toHaveBeenCalled();
  });

  it('shows an empty name when the active strategy is not in the catalog', async () => {
    await open('es-MX', view({ strategyId: 9 }));
    expect(screen.getByText('Estrategia activa: .')).toBeTruthy();
  });

  it('does not show a read that answers after the console closed', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof ok>>();
    api.read.mockReturnValue(pending.promise);
    const { unmount } = render(
      <ShippingAdminConsole texts={t} locale="es-MX" />
    );
    unmount();
    pending.resolve(ok(view()));
    await Promise.resolve();
    expect(screen.queryByText(t.ratesTitle)).toBeNull();
  });
});

describe('the rate by weight in the console (FC 110 F1)', () => {
  /** The catalog with CHARGEABLE_WEIGHT administrable, and the brackets saved. */
  const weighted = (
    weightRules: ShippingAdminView['weightRules'] = [],
    config: Partial<ShippingAdminView['config']> = {}
  ): ShippingAdminView => {
    const data = view(config);
    data.strategies = [
      ...data.strategies,
      {
        id: 4,
        code: 'CHARGEABLE_WEIGHT',
        nameEs: 'Peso cobrable',
        nameEn: 'Chargeable weight',
        administrable: true,
      },
    ];
    data.weightRules = weightRules;
    return data;
  };
  const DHL = [
    { minWeightGrams: 0, maxWeightGrams: 2000, rateMxnCents: 22800 },
    { minWeightGrams: 2000, maxWeightGrams: 5000, rateMxnCents: 29400 },
  ];
  const cell = (label: string, n: number) =>
    screen.getByLabelText(fill(label, { n })) as HTMLInputElement;
  const type = (label: string, n: number, value: string) =>
    fireEvent.change(cell(label, n), { target: { value } });
  const saveWeight = () =>
    fireEvent.click(screen.getByRole('button', { name: t.saveWeight }));
  const choose = (strategyId: number) => {
    fireEvent.change(screen.getByLabelText(t.strategyLabel), {
      target: { value: String(strategyId) },
    });
    fireEvent.click(screen.getByRole('button', { name: t.saveStrategy }));
  };

  it('offers only the strategies it administers, and shows the saved brackets in grams and pesos', async () => {
    await open(
      'es-MX',
      weighted([...DHL.slice(0, 1), { ...DHL[1], maxWeightGrams: null }])
    );
    const select = screen.getByLabelText(t.strategyLabel) as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Tarifa por estado',
      'Peso cobrable',
    ]);
    expect(cell(t.weightFromFor, 1).value).toBe('0');
    expect(cell(t.weightToFor, 1).value).toBe('2000');
    expect(cell(t.weightRateFor, 1).value).toBe('228.00');
    expect(cell(t.weightToFor, 2).value).toBe('');
    expect(cell(t.weightRateFor, 2).value).toBe('294.00');
  });

  it('says a strategy needs its rates first (T1.2 H), and sends nothing', async () => {
    await open('es-MX', weighted());
    choose(4);
    expect(
      await screen.findByText(
        'Antes de usar «Peso cobrable», guarda sus tarifas más abajo.'
      )
    ).toBeTruthy();
    expect(api.config).not.toHaveBeenCalled();
  });

  it('takes a view without brackets as none (an API before FC 110)', async () => {
    const data = weighted();
    delete data.weightRules;
    await open('es-MX', data);
    choose(4);
    expect(
      await screen.findByText(
        'Antes de usar «Peso cobrable», guarda sus tarifas más abajo.'
      )
    ).toBeTruthy();
  });

  it('says the same of the rate by state when it has no rates', async () => {
    const data = weighted(DHL, { strategyId: 4 });
    data.rules = [];
    await open('es-MX', data);
    choose(2);
    expect(
      await screen.findByText(
        'Antes de usar «Tarifa por estado», guarda sus tarifas más abajo.'
      )
    ).toBeTruthy();
  });

  it('switches to the rate by weight keeping free shipping as it is saved', async () => {
    const data = weighted(DHL, {
      isFreeShippingActive: true,
      freeShippingThresholdMxnCents: 150000,
    });
    await open('es-MX', data);
    api.config.mockResolvedValue(
      ok({ ...data, config: { ...data.config, strategyId: 4 } })
    );
    choose(4);
    expect(
      await screen.findByText(
        'Listo. El envío ahora se cobra con «Peso cobrable».'
      )
    ).toBeTruthy();
    expect(api.config).toHaveBeenCalledWith({
      strategyId: 4,
      isFreeShippingActive: true,
      freeShippingThresholdMxnCents: 150000,
    });
    expect(screen.getByText('Estrategia activa: Peso cobrable.')).toBeTruthy();
  });

  it('refuses a saved free shipping that no longer holds (T1.2 A) before sending', async () => {
    await open(
      'es-MX',
      weighted(DHL, {
        isFreeShippingActive: true,
        freeShippingThresholdMxnCents: null,
      })
    );
    choose(4);
    expect(await screen.findByText(t.errors.INVALID_REQUEST)).toBeTruthy();
    expect(api.config).not.toHaveBeenCalled();
  });

  it('captures the DHL table from nothing: each new row starts where the last one ends', async () => {
    await open('es-MX', weighted());
    expect(screen.getByText(t.weightEmpty)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.addBracket }));
    expect(cell(t.weightFromFor, 1).value).toBe('0');
    type(t.weightToFor, 1, '2000');
    type(t.weightRateFor, 1, '228');
    fireEvent.click(screen.getByRole('button', { name: t.addBracket }));
    expect(cell(t.weightFromFor, 2).value).toBe('2000');
    type(t.weightToFor, 2, ' 5000 ');
    type(t.weightRateFor, 2, '294');
    api.weight.mockResolvedValue(ok(weighted(DHL)));
    saveWeight();
    expect(
      await screen.findByText('Listo. Quedaron guardados 2 tramos de peso.')
    ).toBeTruthy();
    expect(api.weight).toHaveBeenCalledWith({ rules: DHL });
  });

  it.each([
    ['a weight that is not whole grams', 'to', '2000.5', t.invalidWeight],
    ['a rate that is not an amount', 'rate', 'gratis', t.invalidWeight],
    ['a bound above 1 000 kg', 'to', '1000001', t.invalidWeight],
    [
      'an empty «To» before the last bracket',
      'to',
      '',
      t.errors.WEIGHT_BRACKET_RANGE_REJECT,
    ],
    ['a gap', 'to', '1500', t.errors.WEIGHT_BRACKETS_CONTIGUITY_REJECT],
  ])(
    'refuses %s in the first bracket before sending (T1.1)',
    async (_name, field, value, message) => {
      await open('es-MX', weighted(DHL));
      const label = { to: t.weightToFor, rate: t.weightRateFor }[
        field
      ] as string;
      type(label, 1, value);
      saveWeight();
      expect(await screen.findByText(message)).toBeTruthy();
      expect(api.weight).not.toHaveBeenCalled();
    }
  );

  it('refuses a table that does not start at 0 g', async () => {
    await open('es-MX', weighted(DHL));
    type(t.weightFromFor, 1, '100');
    saveWeight();
    expect(
      await screen.findByText(t.errors.WEIGHT_BRACKETS_START_REJECT)
    ).toBeTruthy();
  });

  it('removes a bracket, and refuses to save none', async () => {
    await open('es-MX', weighted(DHL.slice(0, 1)));
    fireEvent.click(
      screen.getByRole('button', { name: fill(t.removeBracket, { n: 1 }) })
    );
    expect(screen.getByText(t.weightEmpty)).toBeTruthy();
    saveWeight();
    expect(
      await screen.findByText(t.errors.WEIGHT_BRACKETS_COUNT_REJECT)
    ).toBeTruthy();
  });

  it('stops adding at 20 brackets', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({
      minWeightGrams: i * 100,
      maxWeightGrams: (i + 1) * 100,
      rateMxnCents: 100,
    }));
    await open('es-MX', weighted(twenty));
    expect(
      (screen.getByRole('button', { name: t.addBracket }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it('names the refusal of the API, and shows brackets when the view has none to read', async () => {
    const data = weighted(DHL);
    await open('es-MX', data);
    api.weight.mockResolvedValue(no('WEIGHT_BRACKETS_CONTIGUITY_REJECT'));
    saveWeight();
    expect(
      await screen.findByText(t.errors.WEIGHT_BRACKETS_CONTIGUITY_REJECT)
    ).toBeTruthy();
    cleanup();
    const old = view();
    delete old.weightRules;
    await open('es-MX', old);
    expect(screen.getByText(t.weightEmpty)).toBeTruthy();
  });

  it('speaks English', async () => {
    await open('en', weighted(DHL));
    const en = getMessages('en').account.shipping;
    expect(screen.getByRole('heading', { name: en.weightTitle })).toBeTruthy();
    expect(screen.getByLabelText('Rate of bracket 2')).toBeTruthy();
  });
});
