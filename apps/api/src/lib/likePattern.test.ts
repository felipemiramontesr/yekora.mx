/**
 * FC 105 evidence of the search of the paginated lists (T1.1, `ServerTableSearchGate(V, N)`): the
 * four rows of the gate and the literal wildcards of `LIKE`.
 */
import { describe, expect, it } from 'vitest';
import { judgeSearch } from './likePattern';

/** The longest search a list accepts (T1.1, V). */
const SEARCH_MAX = 200;

describe('judgeSearch · T1.1 (V, N)', () => {
  it.each([
    ['¬V ∧ ¬N: too long and blank', ' '.repeat(SEARCH_MAX + 1)],
    ['¬V ∧ N: too long', 'a'.repeat(SEARCH_MAX + 1)],
    ['¬V: not a string', ['a', 'b']],
  ])('%s → REFUSE_INVALID_QUERY_PARAMS', (_row, raw) => {
    expect(judgeSearch(raw)).toEqual({ code: 'REFUSE_INVALID_QUERY_PARAMS' });
  });

  it.each([undefined, '', '   '])(
    'V ∧ ¬N: %j reads the whole list → QUERY_UNFILTERED_KEYSET',
    (raw) => {
      expect(judgeSearch(raw)).toEqual({ code: 'QUERY_UNFILTERED_KEYSET' });
    }
  );

  it('V ∧ N: trims and escapes → QUERY_FILTERED_KEYSET, at the limit too', () => {
    expect(judgeSearch('  YEK-2026  ')).toEqual({
      code: 'QUERY_FILTERED_KEYSET',
      text: 'YEK-2026',
      pattern: '%YEK-2026%',
    });
    expect(judgeSearch('a'.repeat(SEARCH_MAX)).code).toBe(
      'QUERY_FILTERED_KEYSET'
    );
  });
});

describe('the pattern of a search', () => {
  it('takes \\, % and _ literally', () => {
    expect(judgeSearch(String.raw`50%_off\x`)).toMatchObject({
      pattern: String.raw`%50\%\_off\\x%`,
    });
  });
});
