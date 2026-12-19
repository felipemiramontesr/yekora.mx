import { describe, expect, it } from 'vitest';
import { isOfficialSocialUrl, SOCIAL_PROFILES } from './social';

describe('SOCIAL_PROFILES (FC 112 T0.1)', () => {
  it('holds exactly the two addresses the store gave, and both are official', () => {
    expect(SOCIAL_PROFILES).toEqual([
      { network: 'instagram', url: 'https://www.instagram.com/yekoraoutdoor/' },
      {
        network: 'facebook',
        url: 'https://www.facebook.com/share/1ECoFN6fTy/',
      },
    ]);
    expect(
      SOCIAL_PROFILES.every(({ network, url }) =>
        isOfficialSocialUrl(network, url)
      )
    ).toBe(true);
  });
});

describe('isOfficialSocialUrl (FC 112 T0.2, OWASP A03)', () => {
  it.each([
    ['instagram', 'https://instagram.com/yekoraoutdoor'],
    ['instagram', 'https://www.instagram.com/yekoraoutdoor/'],
    ['facebook', 'https://facebook.com/share/1ECoFN6fTy/'],
    ['facebook', 'https://www.facebook.com/share/1ECoFN6fTy/'],
  ] as const)('accepts %s at %s', (network, url) => {
    expect(isOfficialSocialUrl(network, url)).toBe(true);
  });

  it.each([
    ['plain http', ['http', '//www.instagram.com/yekoraoutdoor/'].join(':')],
    ['a script', 'javascript:alert(1)'],
    ['credentials', 'https://user:pass@www.instagram.com/yekoraoutdoor/'],
    ['a look-alike suffix', 'https://www.instagram.com.example.org/yekora/'],
    ['a look-alike prefix', 'https://notinstagram.com/yekoraoutdoor/'],
    ['another subdomain', 'https://l.instagram.com/yekoraoutdoor/'],
    ['the other network', 'https://www.facebook.com/yekoraoutdoor/'],
    ['another port', 'https://www.instagram.com:8443/yekoraoutdoor/'],
    ['a tracking query', 'https://www.instagram.com/yekoraoutdoor?igsh=abc'],
    ['a fragment', 'https://www.instagram.com/yekoraoutdoor/#x'],
    ['text that is not an address', 'yekoraoutdoor'],
  ])('refuses %s', (_why, url) => {
    expect(isOfficialSocialUrl('instagram', url)).toBe(false);
  });
});
