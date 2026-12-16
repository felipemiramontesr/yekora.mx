import { afterEach, describe, expect, it, vi } from 'vitest';

/** The address of the API is fixed at build time: each case loads the module afresh. */
const load = async (value: string | undefined) => {
  vi.resetModules();
  if (value === undefined) vi.unstubAllEnvs();
  else vi.stubEnv('NEXT_PUBLIC_API_URL', value);
  return (await import('./http')).API_URL;
};

afterEach(() => vi.unstubAllEnvs());

describe('API address (local development override)', () => {
  it('is production when nothing is set', async () => {
    expect(await load(undefined)).toBe('https://apiv1.yekora.mx');
  });

  it('follows a localhost address, for development only', async () => {
    expect(await load('http://localhost:3001')).toBe('http://localhost:3001');
  });

  it('ignores any other address, so a build cannot be pointed elsewhere', async () => {
    expect(await load('https://evil.example')).toBe('https://apiv1.yekora.mx');
    expect(await load('http://localhost.evil.example')).toBe(
      'https://apiv1.yekora.mx'
    );
  });
});

/** The origin of the photos, also fixed at build time (FC 105 F3b). */
const media = async (value: string | undefined) => {
  vi.resetModules();
  vi.unstubAllEnvs();
  if (value !== undefined) vi.stubEnv('NEXT_PUBLIC_MEDIA_ORIGIN', value);
  return (await import('./http')).MEDIA_ORIGIN;
};

describe('origin of the product photos (FC 105 F3b, A03)', () => {
  it('is the API when nothing is set', async () => {
    expect(await media(undefined)).toBe('https://apiv1.yekora.mx');
  });

  it('is the site itself or a localhost port when an E2E build asks', async () => {
    expect(await media('')).toBe('');
    expect(await media('http://localhost:3100')).toBe('http://localhost:3100');
  });

  it('ignores any other origin', async () => {
    for (const value of [
      'https://evil.example',
      'http://localhost.evil.example',
      'http://localhost:3100/x',
      '//evil.example',
      'http://localhost:123456',
    ]) {
      expect(await media(value)).toBe('https://apiv1.yekora.mx');
    }
  });
});
