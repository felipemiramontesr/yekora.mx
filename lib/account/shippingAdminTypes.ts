/**
 * Contract of the shipping console (FC 061, T1.1 and T1.2), shared by the browser and the API
 * (ADR 0008: one set of Zod schemas for both ends): what `/v1/admin/shipping` accepts and
 * answers. It depends on Zod only, so the site bundle can import it.
 *
 * Money is whole MXN cents with VAT included (073_AN); no rate is ever negative.
 *
 * @module
 */
import { z } from 'zod';

/** A rate for each state (`ZONE_RATE`, id 2), the strategy the console administered first. */
export const ZONE_RATE_STRATEGY_ID = 2;

/**
 * Brackets of chargeable weight, the same for all of Mexico (`CHARGEABLE_WEIGHT`, id 4, ADR 0010):
 * the flat DHL eCommerce rate (FC 110, K-113).
 */
export const CHARGEABLE_WEIGHT_STRATEGY_ID = 4;

/** The strategies this console administers (FC 110 T1.2 K); 1, 3 and 5 stay catalog entries. */
export const ADMINISTRABLE_STRATEGY_IDS = [
  ZONE_RATE_STRATEGY_ID,
  CHARGEABLE_WEIGHT_STRATEGY_ID,
] as const;

/** The most brackets a weight table may hold (FC 110 T1.1 N). */
export const MAX_WEIGHT_BRACKETS = 20;

/** The highest bound of a bracket: 1 000 kg, a typing guard. */
const MAX_WEIGHT_GRAMS = 1_000_000;

/** How many federal entities Mexico has, and so how many rates the matrix holds. */
const STATE_COUNT = 32;

/** The highest rate or threshold the console accepts: 100 000.00 MXN, a typing guard. */
export const MAX_CENTS = 10_000_000;

/** A whole, non-negative amount of cents within the guard. */
const cents = z.number().int().min(0).max(MAX_CENTS);

/**
 * Body of `PUT /v1/admin/shipping/config` (T1.1): the active strategy and free shipping. The shape
 * only: whether free shipping holds is A of FC 110 T1.2 ({@link isFreeShippingValid}), judged after
 * the strategy, so each refusal keeps its precedence.
 */
export const shippingConfigRequestSchema = z.strictObject({
  strategyId: z.number().int().min(1).max(5),
  isFreeShippingActive: z.boolean(),
  freeShippingThresholdMxnCents: cents.nullable(),
});

/** One state's rate in the matrix. */
const ruleSchema = z.strictObject({
  zoneId: z.number().int().min(1).max(STATE_COUNT),
  rateMxnCents: cents,
});

/**
 * Body of `PUT /v1/admin/shipping/rules` (T1.2): one rate for each of the 32 states, no state
 * twice and none missing, so the table never leaves a state unserved.
 */
export const shippingRulesRequestSchema = z.strictObject({
  rules: z
    .array(ruleSchema)
    .length(STATE_COUNT)
    .refine(
      (rules) => new Set(rules.map((rule) => rule.zoneId)).size === STATE_COUNT
    ),
});

/** One bracket of chargeable weight: `[min, max)` grams, `max` null for «and up». */
export const weightRuleSchema = z.strictObject({
  minWeightGrams: z.number().int().min(0).max(MAX_WEIGHT_GRAMS),
  maxWeightGrams: z.number().int().min(1).max(MAX_WEIGHT_GRAMS).nullable(),
  rateMxnCents: cents,
});

/**
 * Body of `PUT /v1/admin/shipping/weight-rules` (FC 110): the whole table of brackets, replaced at
 * once. The array cap is a typing guard; how many brackets may be saved is T1.1 N.
 */
export const shippingWeightRulesRequestSchema = z.strictObject({
  rules: z.array(weightRuleSchema).max(MAX_WEIGHT_BRACKETS * 5),
});

/** What the console reads: the configuration, the catalogs it chooses from and the matrix. */
export const shippingAdminViewSchema = z.object({
  config: z.object({
    strategyId: z.number().int(),
    isFreeShippingActive: z.boolean(),
    freeShippingThresholdMxnCents: z.number().int().nullable(),
  }),
  strategies: z.array(
    z.object({
      id: z.number().int(),
      code: z.string(),
      nameEs: z.string(),
      nameEn: z.string(),
      /** Whether this console edits the rates of the strategy (`ZONE_RATE` and `CHARGEABLE_WEIGHT`). */
      administrable: z.boolean(),
    })
  ),
  classes: z.array(
    z.object({
      id: z.number().int(),
      slug: z.string(),
      nameEs: z.string(),
      nameEn: z.string(),
    })
  ),
  zones: z.array(
    z.object({
      id: z.number().int(),
      code: z.string(),
      nameEs: z.string(),
      nameEn: z.string(),
    })
  ),
  /** The active `ZONE_RATE` rate of each state that has one. */
  rules: z.array(ruleSchema),
  /** The active `CHARGEABLE_WEIGHT` brackets, from the lightest (FC 110). */
  weightRules: z.array(weightRuleSchema).optional(),
});

/** What a console write answers: the view after the change. */
export type ShippingAdminView = z.infer<typeof shippingAdminViewSchema>;

/** The body of a configuration write. */
export type ShippingConfigRequest = z.infer<typeof shippingConfigRequestSchema>;

/** The body of a rates write. */
export type ShippingRulesRequest = z.infer<typeof shippingRulesRequestSchema>;

/** The body of a write of the weight brackets. */
export type ShippingWeightRulesRequest = z.infer<
  typeof shippingWeightRulesRequestSchema
>;

/** One bracket of chargeable weight. */
type WeightRule = z.infer<typeof weightRuleSchema>;

/** Why a table of weight brackets is refused (FC 110 T1.1). */
export type ShippingWeightRefusal =
  | 'WEIGHT_BRACKETS_COUNT_REJECT'
  | 'WEIGHT_BRACKET_RANGE_REJECT'
  | 'WEIGHT_BRACKETS_START_REJECT'
  | 'WEIGHT_BRACKETS_CONTIGUITY_REJECT';

/**
 * Whether each bracket is a range at a rate: no negative rate or start, `max` above `min`, and an
 * open `max` only on the last one.
 *
 * @param rules - The brackets.
 * @returns R of T1.1.
 */
function rangesHold(rules: readonly WeightRule[]): boolean {
  const last = rules.length - 1;
  return rules.every((rule, index) => {
    if (rule.rateMxnCents < 0 || rule.minWeightGrams < 0) return false;
    return rule.maxWeightGrams === null
      ? index === last
      : rule.maxWeightGrams > rule.minWeightGrams;
  });
}

/**
 * T1.1 · WeightBracketsValidGate(N, R, S, C), in its order: how many (N, 1 to 20), each a range
 * (R), the first from 0 g (S), and each starting where the one before ends (C), so the table has
 * no gap and no overlap and a weight falls in one bracket at most.
 *
 * Lean mirror: `WeightBracketsValid` in
 * `protocols/formal/110_FC_Envio_Por_Peso_DHL_eCommerce_y_Catalogo_Fisico_K113.lean`.
 *
 * @param rules - The brackets, in the order they are saved.
 * @returns WEIGHT_BRACKETS_ACCEPTED, or the refusal of the first condition that fails.
 */
export function validateWeightBrackets(
  rules: readonly WeightRule[]
): 'WEIGHT_BRACKETS_ACCEPTED' | ShippingWeightRefusal {
  if (rules.length < 1 || rules.length > MAX_WEIGHT_BRACKETS) {
    return 'WEIGHT_BRACKETS_COUNT_REJECT';
  }
  if (!rangesHold(rules)) return 'WEIGHT_BRACKET_RANGE_REJECT';
  if (rules[0].minWeightGrams !== 0) return 'WEIGHT_BRACKETS_START_REJECT';
  const contiguous = rules.every(
    (rule, index) =>
      index === 0 || rule.minWeightGrams === rules[index - 1].maxWeightGrams
  );
  return contiguous
    ? 'WEIGHT_BRACKETS_ACCEPTED'
    : 'WEIGHT_BRACKETS_CONTIGUITY_REJECT';
}

/**
 * Whether free shipping holds (FC 110 T1.2 A): when on, a threshold above zero. When off, any
 * threshold may stay saved for the next time it is turned on; the quote engine reads it only
 * while free shipping is on.
 *
 * @param body - The configuration asked for.
 * @returns A of T1.2: `isFreeShippingActive ⇒ threshold > 0`.
 */
export function isFreeShippingValid(body: ShippingConfigRequest): boolean {
  const threshold = body.freeShippingThresholdMxnCents;
  return !body.isFreeShippingActive || (threshold !== null && threshold > 0);
}

/** What a change of the active strategy comes to (FC 110 T1.2). */
type StrategyActivation =
  | 'SHIPPING_CONFIG_ACCEPTED'
  | 'SHIPPING_STRATEGY_UNSUPPORTED'
  | 'INVALID_REQUEST'
  | 'SHIPPING_STRATEGY_UNAVAILABLE';

/**
 * T1.2 · StrategyActivationGate(K, A, H), in its order: a strategy the console administers and the
 * catalog keeps active (K), a valid free-shipping modifier (A), and at least one active rule (H),
 * so the store is never left quoting every destination as unserved.
 *
 * Lean mirror: `StrategyAllowed` in
 * `protocols/formal/110_FC_Envio_Por_Peso_DHL_eCommerce_y_Catalogo_Fisico_K113.lean`.
 *
 * @param knownAdminStrategy - K.
 * @param freeShippingValid - A.
 * @param hasActiveRules - H.
 * @returns SHIPPING_CONFIG_ACCEPTED, or the refusal of the first condition that fails.
 */
export function decideStrategyActivation(
  knownAdminStrategy: boolean,
  freeShippingValid: boolean,
  hasActiveRules: boolean
): StrategyActivation {
  if (!knownAdminStrategy) return 'SHIPPING_STRATEGY_UNSUPPORTED';
  if (!freeShippingValid) return 'INVALID_REQUEST';
  if (!hasActiveRules) return 'SHIPPING_STRATEGY_UNAVAILABLE';
  return 'SHIPPING_CONFIG_ACCEPTED';
}
