/**
 * The diagnosis of the sending domain's mail authentication (FC 088 T2.4): SPF, DKIM and DMARC,
 * read live from DNS before anyone launches a campaign.
 *
 * Each record gets one verdict: `ok` when it is published, `missing` when DNS answers that it is
 * not, and `error` when the lookup fails or takes longer than {@link LOOKUP_TIMEOUT_MS}. An error
 * is never taken for ok, and the domain is `ready` only when the three are ok. DMARC with
 * `p=none` is ok (it is published); the console shows it as a warning.
 *
 * DKIM is checked on the three selectors Hostinger publishes, fixed here so no new setting is
 * needed. The resolver is a port, so the tests inject one and never touch the network.
 *
 * @module
 */
import { Resolver } from 'node:dns/promises';
import type {
  Deliverability,
  MailAuthStatus,
} from '../../../../lib/account/campaignTypes';

/** The DKIM selectors of Hostinger's mail (811_AN). */
const DKIM_SELECTORS = [
  'hostingermail-a',
  'hostingermail-b',
  'hostingermail-c',
] as const;

/** The longest one lookup may take before it counts as an error. */
const LOOKUP_TIMEOUT_MS = 3000;

/** The two lookups the diagnosis needs. */
export interface DnsPort {
  /** The TXT records of a name, each as its chunks. */
  resolveTxt(name: string): Promise<string[][]>;
  /** The CNAME targets of a name. */
  resolveCname(name: string): Promise<string[]>;
}

/** What one lookup found: the records, none, or a failure. */
type Lookup<T> = { found: T } | { status: 'missing' | 'error' };

/** DNS codes that mean "this name has no such record", not a failure. */
const ABSENT = new Set(['ENOTFOUND', 'ENODATA']);

/** Runs one lookup with a deadline, and sorts its failure into missing or error. */
async function lookup<T>(work: Promise<T>): Promise<Lookup<T>> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('DNS_TIMEOUT')),
      LOOKUP_TIMEOUT_MS
    );
  });
  try {
    return { found: await Promise.race([work, deadline]) };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return {
      status:
        typeof code === 'string' && ABSENT.has(code) ? 'missing' : 'error',
    };
  } finally {
    clearTimeout(timer);
  }
}

/** The TXT records of a name, each joined into one string. */
async function texts(dns: DnsPort, name: string): Promise<Lookup<string[]>> {
  const answer = await lookup(dns.resolveTxt(name));
  return 'found' in answer
    ? { found: answer.found.map((chunks) => chunks.join('')) }
    : answer;
}

/** The verdict on SPF: a TXT record of the domain that starts with `v=spf1`. */
async function spfOf(dns: DnsPort, domain: string): Promise<MailAuthStatus> {
  const answer = await texts(dns, domain);
  if (!('found' in answer)) return answer.status;
  return answer.found.some((record) => /^v=spf1(\s|$)/i.test(record))
    ? 'ok'
    : 'missing';
}

/** The verdict on one DKIM selector: a CNAME to the provider's key, or the key itself in TXT. */
async function selectorOf(dns: DnsPort, name: string): Promise<MailAuthStatus> {
  const alias = await lookup(dns.resolveCname(name));
  if ('found' in alias) return alias.found.length > 0 ? 'ok' : 'missing';
  if (alias.status === 'error') return 'error';
  const answer = await texts(dns, name);
  if (!('found' in answer)) return answer.status;
  return answer.found.some((record) => /(^|;)\s*p=[A-Za-z0-9+/]/.test(record))
    ? 'ok'
    : 'missing';
}

/** The verdict on DKIM: ok when every selector is; an error anywhere is an error. */
async function dkimOf(
  dns: DnsPort,
  domain: string
): Promise<Deliverability['dkim']> {
  const verdicts = await Promise.all(
    DKIM_SELECTORS.map((selector) =>
      selectorOf(dns, `${selector}._domainkey.${domain}`)
    )
  );
  const selectors = DKIM_SELECTORS.filter((_, i) => verdicts[i] === 'ok');
  let status: MailAuthStatus = 'ok';
  if (verdicts.includes('error')) status = 'error';
  else if (verdicts.includes('missing')) status = 'missing';
  return { status, selectors };
}

/** The verdict on DMARC and its policy: a TXT record of `_dmarc` that starts with `v=DMARC1`. */
async function dmarcOf(
  dns: DnsPort,
  domain: string
): Promise<Deliverability['dmarc']> {
  const answer = await texts(dns, `_dmarc.${domain}`);
  if (!('found' in answer)) return { status: answer.status, policy: null };
  const record = answer.found.find((text) => /^v=DMARC1(\s|;|$)/i.test(text));
  if (record === undefined) return { status: 'missing', policy: null };
  const policy = /(?:^|;)\s*p=([a-z]+)/i.exec(record)?.[1].toLowerCase();
  return { status: 'ok', policy: policy ?? null };
}

/**
 * Diagnoses the mail authentication of a domain (T2.4).
 *
 * @param dns - The resolver.
 * @param domain - The domain of the sender address.
 * @returns The verdict of each record and whether the domain is ready to send campaigns.
 */
export async function diagnoseMailAuth(
  dns: DnsPort,
  domain: string
): Promise<Deliverability> {
  const [spf, dkim, dmarc] = await Promise.all([
    spfOf(dns, domain),
    dkimOf(dns, domain),
    dmarcOf(dns, domain),
  ]);
  return {
    domain,
    ready: spf === 'ok' && dkim.status === 'ok' && dmarc.status === 'ok',
    spf: { status: spf },
    dkim,
    dmarc,
  };
}

/**
 * The domain that sends the mail: the part after `@` of the sender address.
 *
 * @param from - MAIL_FROM, bare or as `Name <address>`.
 * @returns The domain, in lower case, or null when the address has none.
 */
export function senderDomain(from: string): string | null {
  const domain = /@([a-z0-9.-]+\.[a-z]{2,})>?\s*$/i.exec(from)?.[1];
  return domain === undefined ? null : domain.toLowerCase();
}

/**
 * The system resolver, with its own timeout and a single try, as a {@link DnsPort}.
 *
 * @returns The port.
 */
export function systemDns(): DnsPort {
  const resolver = new Resolver({ timeout: LOOKUP_TIMEOUT_MS, tries: 1 });
  return {
    resolveTxt: (name) => resolver.resolveTxt(name),
    resolveCname: (name) => resolver.resolveCname(name),
  };
}
