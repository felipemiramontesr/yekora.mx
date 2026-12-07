/**
 * FC 088 evidence of the unsubscribe token (T1.3 S and F, T2.3): it names the account and never
 * the e-mail, it is bound to AUTH_SECRET through its own HKDF domain, a changed byte or another
 * secret makes it invalid, and after 90 days it has expired.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  issueStockAlertToken,
  issueUnsubscribeToken,
  readStockAlertToken,
  readUnsubscribeToken,
} from './campaignTokens';

const SECRET = Buffer.alloc(32, 7);
const USER = '0a1b2c3d-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-04T18:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

describe('the campaign unsubscribe token (FC 088 T1.3)', () => {
  it('names the account and when it was issued, safe in a URL, and reads back', () => {
    const token = issueUnsubscribeToken(SECRET, USER, NOW);
    expect(token).toMatch(
      new RegExp(`^v1\\.${USER}\\.${NOW.getTime() / 1000}\\.[A-Za-z0-9_-]{43}$`)
    );
    expect(encodeURIComponent(token)).toBe(token);
    expect(readUnsubscribeToken(SECRET, token, NOW)).toEqual({ userId: USER });
  });

  it('is keyed by HKDF of AUTH_SECRET, never by AUTH_SECRET itself', () => {
    const token = issueUnsubscribeToken(SECRET, USER, NOW);
    const signed = token.slice(0, token.lastIndexOf('.'));
    const naive = createHmac('sha256', SECRET)
      .update(signed)
      .digest('base64url');
    expect(token.endsWith(naive)).toBe(false);
  });

  it('S: refuses a malformed token, a changed account and another secret', () => {
    const token = issueUnsubscribeToken(SECRET, USER, NOW);
    const other = USER.replace(/1$/, '2');
    for (const bad of [
      '',
      'v1.not-a-token',
      token.replace('v1.', 'v2.'),
      token.replace(USER, other),
      `${token}x`,
    ]) {
      expect(readUnsubscribeToken(SECRET, bad, NOW)).toBe(
        'UNSUBSCRIBE_TOKEN_INVALID'
      );
    }
    expect(readUnsubscribeToken(Buffer.alloc(32, 8), token, NOW)).toBe(
      'UNSUBSCRIBE_TOKEN_INVALID'
    );
  });

  it('S before F: a forged old token is invalid, not expired', () => {
    const old = issueUnsubscribeToken(
      Buffer.alloc(32, 8),
      USER,
      new Date(NOW.getTime() - 200 * DAY_MS)
    );
    expect(readUnsubscribeToken(SECRET, old, NOW)).toBe(
      'UNSUBSCRIBE_TOKEN_INVALID'
    );
  });

  it('F: unsubscribes for 90 days, then has expired', () => {
    const issued = new Date(NOW.getTime() - 90 * DAY_MS);
    const token = issueUnsubscribeToken(SECRET, USER, issued);
    expect(readUnsubscribeToken(SECRET, token, NOW)).toEqual({ userId: USER });
    expect(
      readUnsubscribeToken(SECRET, token, new Date(NOW.getTime() + 1000))
    ).toBe('UNSUBSCRIBE_TOKEN_EXPIRED');
  });
});

describe('the stock-alert unsubscribe token (FC 093)', () => {
  it('has its own tag and reads back', () => {
    const token = issueStockAlertToken(SECRET, USER, NOW);
    expect(token.startsWith(`sa1.${USER}.`)).toBe(true);
    expect(readStockAlertToken(SECRET, token, NOW)).toEqual({ userId: USER });
  });

  it('never opens the other kind, in either direction', () => {
    const alert = issueStockAlertToken(SECRET, USER, NOW);
    const campaign = issueUnsubscribeToken(SECRET, USER, NOW);
    expect(readUnsubscribeToken(SECRET, alert, NOW)).toBe(
      'UNSUBSCRIBE_TOKEN_INVALID'
    );
    expect(readStockAlertToken(SECRET, campaign, NOW)).toBe(
      'UNSUBSCRIBE_TOKEN_INVALID'
    );
    // Even with the tag renamed, the mac of another domain does not verify.
    expect(
      readStockAlertToken(SECRET, campaign.replace('v1.', 'sa1.'), NOW)
    ).toBe('UNSUBSCRIBE_TOKEN_INVALID');
  });

  it('expires after 90 days like the other kind', () => {
    const token = issueStockAlertToken(
      SECRET,
      USER,
      new Date(NOW.getTime() - 91 * DAY_MS)
    );
    expect(readStockAlertToken(SECRET, token, NOW)).toBe(
      'UNSUBSCRIBE_TOKEN_EXPIRED'
    );
  });
});
