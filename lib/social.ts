/**
 * Social profiles of the store (FC 112, T0.1): the only place their addresses live, for the footer
 * and for `sameAs` in the structured data.
 *
 * They are plain links. Nothing of these networks is loaded on the site: no script, pixel or
 * embed, so the cookie notice («no third-party cookies») stays true (T0.2).
 *
 * @module
 */

/** A network where the store has a profile. */
type SocialNetwork = 'instagram' | 'facebook';

/** The profile of the store in one network. */
interface SocialProfile {
  /** Network, also the key of its label in `messages.footer.social`. */
  network: SocialNetwork;
  /** Address of the profile, as the store gave it. */
  url: string;
}

/** The only hosts a link may lead to, matched whole so that a look-alike domain never passes. */
const OFFICIAL_HOSTS: Record<SocialNetwork, readonly string[]> = {
  instagram: ['instagram.com', 'www.instagram.com'],
  facebook: ['facebook.com', 'www.facebook.com'],
};

/**
 * Whether an address is a safe link to a network: `https:`, its official host, the default port,
 * and no credentials, query or fragment, which is where tracking codes travel (OWASP A03).
 *
 * @param network - Network the address says it belongs to.
 * @param url - Address to check.
 */
export function isOfficialSocialUrl(
  network: SocialNetwork,
  url: string
): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, host, pathname, href } = new URL(url);
  return (
    protocol === 'https:' &&
    OFFICIAL_HOSTS[network].includes(host) &&
    // Rebuilt from its safe parts: anything else in the address makes the two differ.
    href === `https://${host}${pathname}`
  );
}

/**
 * The profiles the site links, in order, as the store gave them and GrayMan confirmed (2026-12-19).
 * The Facebook app issues its address in the `/share/` form.
 */
export const SOCIAL_PROFILES: readonly SocialProfile[] = [
  { network: 'instagram', url: 'https://www.instagram.com/yekoraoutdoor/' },
  { network: 'facebook', url: 'https://www.facebook.com/share/1ECoFN6fTy/' },
];
