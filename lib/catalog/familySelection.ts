/**
 * Which variant of a family is chosen (FC 148 T2.3): the page keeps one value per axis and this
 * module says which SKU they make, what each other value would give and what to keep of a choice that
 * no variant has. Pure: the page draws it and the address carries it.
 *
 * @module
 */
import type { Product } from '@/lib/api/catalogClient';

/** The value chosen of each axis, by property code; an axis without one is still to be chosen. */
export type Choice = Readonly<Record<string, string>>;

/** An axis as the choice needs it. */
interface ChoiceAxis {
  groupCode: string;
  values: readonly { valueCode: string }[];
}

/** A variant as the choice needs it. */
type Choosable = Pick<Product, 'variantValues'> & {
  availability: 'none' | 'low' | 'ok';
};

/** What a value would give with the rest of the choice: units, none left, or no such variant. */
type ValueState = 'available' | 'soldOut' | 'notMade';

/** The value a variant has of each axis. */
function valuesOf({ variantValues = [] }: Choosable): Choice {
  return Object.fromEntries(
    variantValues.map(({ groupCode, valueCode }) => [groupCode, valueCode])
  );
}

/** Whether a variant has every value of a choice. */
function fits(variant: Choosable, choice: Choice): boolean {
  const values = valuesOf(variant);
  return Object.entries(choice).every(
    ([group, value]) => values[group] === value
  );
}

/**
 * The choice a page starts with: nothing, except the axes that only come in one value.
 *
 * @param axes - The axes of the family.
 */
export function firstChoice(axes: readonly ChoiceAxis[]): Choice {
  return Object.fromEntries(
    axes
      .filter(({ values }) => values.length === 1)
      .map(({ groupCode, values }) => [groupCode, values[0].valueCode])
  );
}

/**
 * The choice that picks one variant.
 *
 * @param variant - The variant.
 */
export function choiceOf(variant: Choosable): Choice {
  return valuesOf(variant);
}

/**
 * The variant a choice makes.
 *
 * @param variants - The variants of the family.
 * @param axes - Its axes.
 * @param choice - What is chosen.
 * @returns The variant, or undefined while some axis has no value.
 */
export function chosenVariant<V extends Choosable>(
  variants: readonly V[],
  axes: readonly ChoiceAxis[],
  choice: Choice
): V | undefined {
  return axes.every(({ groupCode }) => choice[groupCode] !== undefined)
    ? variants.find((variant) => fits(variant, choice))
    : undefined;
}

/**
 * The choice after picking a value: the others stay, unless no variant has them all. Then the one
 * just picked wins and the rest start again, so the person is never left in a dead end.
 *
 * @param variants - The variants of the family.
 * @param axes - Its axes.
 * @param choice - What was chosen.
 * @param group - The axis.
 * @param value - The value picked.
 */
export function withValue(
  variants: readonly Choosable[],
  axes: readonly ChoiceAxis[],
  choice: Choice,
  group: string,
  value: string
): Choice {
  const next = { ...choice, [group]: value };
  return variants.some((variant) => fits(variant, next))
    ? next
    : { ...firstChoice(axes), [group]: value };
}

/**
 * What a value would give with the rest of the choice.
 *
 * @param variants - The variants of the family.
 * @param choice - What is chosen.
 * @param group - The axis.
 * @param value - The value.
 */
export function stateOfValue(
  variants: readonly Choosable[],
  choice: Choice,
  group: string,
  value: string
): ValueState {
  const made = variants.filter((variant) =>
    fits(variant, { ...choice, [group]: value })
  );
  if (made.length === 0) return 'notMade';
  return made.some(({ availability }) => availability !== 'none')
    ? 'available'
    : 'soldOut';
}
