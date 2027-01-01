/**
 * FC 148 T2.3 evidence of the choice of a variant: it starts empty but for the axes of one value, a
 * full one makes one SKU, a value no variant has with the rest starts the others again, and each
 * value says whether there is any, none left or no such variant.
 */
import { describe, expect, it } from 'vitest';
import {
  choiceOf,
  chosenVariant,
  firstChoice,
  stateOfValue,
  withValue,
} from './familySelection';

const axis = (groupCode: string, ...values: string[]) => ({
  groupCode,
  values: values.map((valueCode) => ({ valueCode })),
});
const variant = (
  color: string,
  size: string,
  availability: 'ok' | 'low' | 'none'
) => ({
  availability,
  variantValues: [
    { groupCode: 'color', groupName: '', valueCode: color, valueName: '' },
    { groupCode: 'talla', groupName: '', valueCode: size, valueName: '' },
  ],
});
const AXES = [axis('color', 'negro', 'cafe'), axis('talla', '26', '27')];
const BLACK_26 = variant('negro', '26', 'ok');
const BLACK_27 = variant('negro', '27', 'none');
const BROWN_26 = variant('cafe', '26', 'low');
const ALL = [BLACK_26, BLACK_27, BROWN_26];

describe('the choice of a variant (FC 148 T2.3)', () => {
  it('starts with nothing but the axes that come in one value', () => {
    expect(firstChoice(AXES)).toEqual({});
    expect(firstChoice([AXES[0], axis('talla', 'unica')])).toEqual({
      talla: 'unica',
    });
  });

  it('makes one variant once every axis has a value, and no one before', () => {
    expect(chosenVariant(ALL, AXES, { color: 'negro' })).toBeUndefined();
    expect(chosenVariant(ALL, AXES, choiceOf(BLACK_27))).toBe(BLACK_27);
    expect(
      chosenVariant(ALL, AXES, { color: 'cafe', talla: '27' })
    ).toBeUndefined();
  });

  it('keeps the rest of the choice, unless no variant has it with the value picked', () => {
    const black27 = choiceOf(BLACK_27);
    expect(withValue(ALL, AXES, black27, 'talla', '26')).toEqual({
      color: 'negro',
      talla: '26',
    });
    expect(withValue(ALL, AXES, black27, 'color', 'cafe')).toEqual({
      color: 'cafe',
    });
  });

  it('says what each value would give with the rest', () => {
    expect(stateOfValue(ALL, {}, 'talla', '27')).toBe('soldOut');
    expect(stateOfValue(ALL, { color: 'cafe' }, 'talla', '26')).toBe(
      'available'
    );
    expect(stateOfValue(ALL, { color: 'cafe' }, 'talla', '27')).toBe('notMade');
    expect(stateOfValue([{ availability: 'ok' }], {}, 'talla', '26')).toBe(
      'notMade'
    );
  });
});
