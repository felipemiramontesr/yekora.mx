// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getHeaderUser } from '@/lib/account/headerSession';
import { updateProfile } from '@/lib/api/accountDataClient';
import { rememberLocale } from './rememberLocale';

vi.mock('@/lib/account/headerSession', () => ({ getHeaderUser: vi.fn() }));
vi.mock('@/lib/api/accountDataClient', () => ({ updateProfile: vi.fn() }));

beforeEach(() => {
  vi.mocked(getHeaderUser).mockReset().mockReturnValue(null);
  vi.mocked(updateProfile).mockReset();
});
afterEach(() => {
  document.cookie = 'yekora_locale=; Max-Age=0; Path=/';
  vi.unstubAllGlobals();
});

describe('rememberLocale (FC 092 T2.2)', () => {
  it('writes only the cookie when nobody is signed in', () => {
    rememberLocale('en');
    expect(document.cookie).toContain('yekora_locale=en');
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it.each(['4929421780', null])(
    'also saves the language of a signed-in account (phone %s), kept alive past the page change',
    (phone) => {
      vi.mocked(getHeaderUser).mockReturnValue({
        fullName: 'Ana Flores Baca',
        phone,
      } as never);
      rememberLocale('en');
      expect(document.cookie).toContain('yekora_locale=en');
      const [input, send] = vi.mocked(updateProfile).mock.calls[0] ?? [];
      expect(input).toEqual({ preferredLocale: 'en' });
      const fetched = vi.fn();
      vi.stubGlobal('fetch', fetched);
      void send?.('/x', { method: 'PATCH' });
      expect(fetched).toHaveBeenCalledWith('/x', {
        method: 'PATCH',
        keepalive: true,
      });
    }
  );
});
