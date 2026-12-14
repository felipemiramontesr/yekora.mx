import { describe, expect, it, vi } from 'vitest';
import { CatalogNetExhausted } from '@/lib/api/catalogClient';
import { markNetFailure } from './buildCatalog';

const RUN = {
  RUNNER_TEMP: '/runner/tmp',
  GITHUB_JOB: 'site-build',
  GITHUB_RUN_ID: '49189575777',
  GITHUB_RUN_ATTEMPT: '2',
};

describe('buildCatalog · the network marker (FC 104 T2.2)', () => {
  it('leaves CATALOG_NET_EXHAUSTED when the attempts ran out on the network', () => {
    const write = vi.fn();
    const path = markNetFailure(
      new CatalogNetExhausted(
        'CATALOG_NET_EXHAUSTED: fetch failed (4 attempts)'
      ),
      RUN,
      write
    );
    expect(path).toMatch(/apiv1-failure\.json$/);
    expect(JSON.parse(write.mock.calls[0][1])).toEqual({
      reason: 'CATALOG_NET_EXHAUSTED',
      job: 'site-build',
      runId: 49189575777,
      runAttempt: 2,
    });
  });

  it.each([
    [
      'an API that never woke',
      new Error('CATALOG_RETRIES_EXHAUSTED: API not ready (4 attempts)'),
    ],
    ['a 4xx', new Error('Catalog API answered 404 for /v1/catalog')],
    ['a payload outside the contract', new TypeError('Expected string')],
    [
      'a forbidden origin',
      new Error('CATALOG_ORIGIN_FORBIDDEN: http://evil.test'),
    ],
  ])('never leaves a marker for %s', (_case, error) => {
    const write = vi.fn();
    expect(markNetFailure(error, RUN, write)).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});
