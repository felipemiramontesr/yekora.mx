import { describe, expect, it, vi } from 'vitest';
import { CatalogNetExhausted } from '@/lib/api/catalogClient';
import { catalogSource, markNetFailure } from './buildCatalog';

// FC 107 F2: only api-release still reaches apiv1.yekora.mx and may leave the marker.
const RUN = {
  RUNNER_TEMP: '/runner/tmp',
  GITHUB_JOB: 'api-release',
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
      job: 'api-release',
      runId: 49189575777,
      runAttempt: 2,
    });
  });

  it('never leaves one in the site build, which reads catalog-data (FC 107 F2)', () => {
    const write = vi.fn();
    const exhausted = new CatalogNetExhausted('CATALOG_NET_EXHAUSTED: x');
    expect(
      markNetFailure(exhausted, { ...RUN, GITHUB_JOB: 'site-build' }, write)
    ).toBeNull();
    expect(write).not.toHaveBeenCalled();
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

describe('buildCatalog · one source of the catalog (FC 107 T2.1)', () => {
  it.each([
    [
      { CATALOG_SNAPSHOT_FILE: 'runner/catalog-snapshot.json' },
      { kind: 'file', file: 'runner/catalog-snapshot.json' },
    ],
    [
      { CATALOG_API_URL: 'http://127.0.0.1:3001' },
      { kind: 'api', url: 'http://127.0.0.1:3001' },
    ],
    [
      { CATALOG_FIXTURE: 'e2e/fixtures/catalog.json' },
      { kind: 'fixture', file: 'e2e/fixtures/catalog.json' },
    ],
    [{}, { kind: 'empty' }],
    [{ CATALOG_SNAPSHOT_FILE: '' }, { kind: 'empty' }],
  ])('%j → %j', (env, source) => {
    expect(catalogSource(env)).toEqual(source);
  });

  it.each([
    [
      {
        CATALOG_SNAPSHOT_FILE: 'a',
        CATALOG_API_URL: 'https://apiv1.yekora.mx',
      },
    ],
    [{ CATALOG_SNAPSHOT_FILE: 'a', CATALOG_FIXTURE: 'b' }],
    [{ CATALOG_API_URL: 'http://127.0.0.1:3001', CATALOG_FIXTURE: 'b' }],
  ])('fails closed when more than one is set: %j', (env) => {
    expect(() => catalogSource(env)).toThrow(
      'Set only one of CATALOG_SNAPSHOT_FILE, CATALOG_API_URL or CATALOG_FIXTURE.'
    );
  });
});
