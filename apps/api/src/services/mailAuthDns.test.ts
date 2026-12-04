/**
 * FC 088 evidence of the deliverability diagnosis (T2.4): each of SPF, DKIM (the three Hostinger
 * selectors) and DMARC is ok, missing or error; a failed or timed-out lookup is an error and never
 * ok; the domain is ready only when the three are ok; DMARC `p=none` is ok with its policy shown.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type DnsPort,
  diagnoseMailAuth,
  senderDomain,
  systemDns,
} from './mailAuthDns';

const { resolveTxt, resolveCname, created } = vi.hoisted(() => ({
  resolveTxt: vi.fn(),
  resolveCname: vi.fn(),
  created: vi.fn(),
}));
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    constructor(options: object) {
      created(options);
    }
    resolveTxt = resolveTxt;
    resolveCname = resolveCname;
  },
}));

/** A DNS error with its code, as node:dns rejects. */
const dnsError = (code: string) => Object.assign(new Error(code), { code });

/** A resolver of fixed answers; a name it does not know has no records. */
function fakeDns(
  txt: Record<string, string[][] | Error>,
  cname: Record<string, string[] | Error> = {}
): DnsPort {
  const answer = <T>(table: Record<string, T | Error>, name: string) => {
    const found = table[name];
    if (found === undefined) return Promise.reject(dnsError('ENODATA'));
    return found instanceof Error
      ? Promise.reject(found)
      : Promise.resolve(found);
  };
  return {
    resolveTxt: (name) => answer(txt, name),
    resolveCname: (name) => answer(cname, name),
  };
}

const HOSTINGER_DKIM = {
  'hostingermail-a._domainkey.yekora.mx': ['a._domainkey.hostinger.example'],
  'hostingermail-b._domainkey.yekora.mx': ['b._domainkey.hostinger.example'],
  'hostingermail-c._domainkey.yekora.mx': ['c._domainkey.hostinger.example'],
};
const SPF = { 'yekora.mx': [['v=spf1 include:_spf.mail.hostinger.com ~all']] };
const DMARC = (record: string) => ({ '_dmarc.yekora.mx': [[record]] });

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('the SPF, DKIM and DMARC diagnosis (FC 088 T2.4)', () => {
  it('is ready when the three are published, and shows a monitoring DMARC policy', async () => {
    const dns = fakeDns(
      { ...SPF, ...DMARC('v=DMARC1; p=none; rua=mailto:dmarc@yekora.mx') },
      HOSTINGER_DKIM
    );
    expect(await diagnoseMailAuth(dns, 'yekora.mx')).toEqual({
      domain: 'yekora.mx',
      ready: true,
      spf: { status: 'ok' },
      dkim: {
        status: 'ok',
        selectors: ['hostingermail-a', 'hostingermail-b', 'hostingermail-c'],
      },
      dmarc: { status: 'ok', policy: 'none' },
    });
  });

  it('reads SPF split in chunks and DKIM published as a TXT key instead of a CNAME', async () => {
    const key = 'v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC';
    const dns = fakeDns({
      'yekora.mx': [['google-site-verification=x'], ['v=spf1 ', '-all']],
      ...DMARC('v=DMARC1;p=REJECT'),
      'hostingermail-a._domainkey.yekora.mx': [[key]],
      'hostingermail-b._domainkey.yekora.mx': [[key]],
      'hostingermail-c._domainkey.yekora.mx': [[key]],
    });
    const verdict = await diagnoseMailAuth(dns, 'yekora.mx');
    expect(verdict.ready).toBe(true);
    expect(verdict.dmarc).toEqual({ status: 'ok', policy: 'reject' });
  });

  it('is missing what DNS says does not exist, and then never ready', async () => {
    const dns = fakeDns(
      {
        'yekora.mx': [['v=spf2.0/pra']],
        '_dmarc.yekora.mx': [['v=spf1 -all']],
        'hostingermail-c._domainkey.yekora.mx': [['v=DKIM1; p=']],
      },
      {
        'hostingermail-a._domainkey.yekora.mx': [],
        'hostingermail-b._domainkey.yekora.mx': dnsError('ENOTFOUND'),
      }
    );
    expect(await diagnoseMailAuth(dns, 'yekora.mx')).toEqual({
      domain: 'yekora.mx',
      ready: false,
      spf: { status: 'missing' },
      dkim: { status: 'missing', selectors: [] },
      dmarc: { status: 'missing', policy: null },
    });
  });

  it('is an error, never ok, when a lookup fails, and DMARC without a policy keeps none', async () => {
    const dns = fakeDns(
      {
        'yekora.mx': dnsError('ESERVFAIL'),
        ...DMARC('v=DMARC1'),
        'hostingermail-a._domainkey.yekora.mx': dnsError('ETIMEOUT'),
      },
      {
        'hostingermail-b._domainkey.yekora.mx': ['b.example'],
        'hostingermail-c._domainkey.yekora.mx': new Error('no code at all'),
      }
    );
    const verdict = await diagnoseMailAuth(dns, 'yekora.mx');
    expect(verdict).toMatchObject({
      ready: false,
      spf: { status: 'error' },
      dkim: { status: 'error', selectors: ['hostingermail-b'] },
      dmarc: { status: 'ok', policy: null },
    });
    const failed = await diagnoseMailAuth(
      fakeDns({ '_dmarc.yekora.mx': dnsError('EREFUSED') }),
      'yekora.mx'
    );
    expect(failed.dmarc).toEqual({ status: 'error', policy: null });
  });

  it('counts a lookup that never answers as an error after 3 seconds', async () => {
    vi.useFakeTimers();
    const silent: DnsPort = {
      resolveTxt: () => new Promise(() => undefined),
      resolveCname: () => new Promise(() => undefined),
    };
    const pending = diagnoseMailAuth(silent, 'yekora.mx');
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toMatchObject({
      ready: false,
      spf: { status: 'error' },
      dkim: { status: 'error' },
      dmarc: { status: 'error' },
    });
  });
});

describe('the sending domain and the system resolver', () => {
  it('takes the domain of the sender address, bare or with a display name', () => {
    expect(senderDomain('YĒKORA <No-Reply@Yekora.MX>')).toBe('yekora.mx');
    expect(senderDomain('no-reply@yekora.mx')).toBe('yekora.mx');
    expect(senderDomain('YĒKORA')).toBeNull();
  });

  it('asks the system resolver once, with its own timeout', async () => {
    resolveTxt.mockResolvedValue([['v=spf1 -all']]);
    resolveCname.mockResolvedValue(['x.example']);
    const dns = systemDns();
    expect(created).toHaveBeenCalledWith({ timeout: 3000, tries: 1 });
    expect(await dns.resolveTxt('yekora.mx')).toEqual([['v=spf1 -all']]);
    expect(await dns.resolveCname('a.yekora.mx')).toEqual(['x.example']);
  });
});
