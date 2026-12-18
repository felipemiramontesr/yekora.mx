import { describe, expect, it } from 'vitest';
import {
  classifySshConnectError,
  decideA1Probe,
  SSH_NETWORK_PATTERN,
  SSH_REFUSAL_PATTERN,
  decideSshConnectRetry,
  SSH_CONNECT_MAX_ATTEMPTS,
  SSH_CONNECT_WAITS_SECONDS,
} from './sshConnectGate';

const TIMEOUT = 'ssh: connect to host *** port ***: Connection timed out';

describe('classifySshConnectError (FC 108 T1.1 N)', () => {
  it.each([
    [255, TIMEOUT, 'HOSTINGER_SSH_TIMEOUT'],
    [
      '255',
      'ssh: connect to host x port 22: Operation timed out',
      'HOSTINGER_SSH_TIMEOUT',
    ],
    [
      255,
      'banner exchange: Connection to x port 22: timed out',
      'HOSTINGER_SSH_TIMEOUT',
    ],
    [
      255,
      'ssh: connect to host x port 22: Connection refused',
      'HOSTINGER_SSH_REFUSED',
    ],
    [
      255,
      'kex_exchange_identification: read: Connection reset by peer',
      'HOSTINGER_SSH_REFUSED',
    ],
    [
      255,
      'ssh: connect to host x port 22: No route to host',
      'HOSTINGER_SSH_REFUSED',
    ],
    [
      255,
      'ssh: connect to host x port 22: Network is unreachable',
      'HOSTINGER_SSH_REFUSED',
    ],
    [
      255,
      'kex_exchange_identification: Connection closed by remote host',
      'HOSTINGER_SSH_REFUSED',
    ],
  ])('exit %s with %j is the network: %s', (code, stderr, reason) => {
    expect(classifySshConnectError(code, stderr)).toBe(reason);
  });

  it.each([
    ['Host key verification failed.'],
    [
      '@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nConnection timed out',
    ],
    ['user@host: Permission denied (publickey).'],
    ['Authentication failed. Connection reset by peer'],
    [
      'FATAL A1: the deploy key opens a shell on the account. Connection timed out',
    ],
  ])(
    'a refusal no retry can fix is never the network, even with 255: %j',
    (stderr) => {
      expect(classifySshConnectError(255, stderr)).toBeNull();
    }
  );

  it.each([
    [0, TIMEOUT],
    [1, TIMEOUT],
    [12, 'rsync error: error in rsync protocol data stream (code 12)'],
    ['', TIMEOUT],
    ['x', TIMEOUT],
  ])('exit %j is not ssh failing to connect', (code, stderr) => {
    expect(classifySshConnectError(code, stderr)).toBeNull();
  });

  it('an unknown 255 without a transport message is not retried', () => {
    expect(
      classifySshConnectError(
        255,
        'mux_client_request_session: read from master failed'
      )
    ).toBeNull();
    expect(classifySshConnectError(255, '')).toBeNull();
  });
});

describe('decideSshConnectRetry (FC 108 T1.1, 8 rows)', () => {
  it.each([
    [true, true, true, 'SSH_RETRY_CONNECT'],
    [true, true, false, 'SSH_NETWORK_EXHAUSTED_MARK'],
    [true, false, true, 'SSH_POST_TRANSFER_NO_RETRY'],
    [true, false, false, 'SSH_POST_TRANSFER_NO_RETRY'],
    [false, true, true, 'SSH_NON_NETWORK_FATAL'],
    [false, true, false, 'SSH_NON_NETWORK_FATAL'],
    [false, false, true, 'SSH_NON_NETWORK_FATAL'],
    [false, false, false, 'SSH_NON_NETWORK_FATAL'],
  ] as const)('N=%s B=%s A=%s → %s', (n, b, a, code) => {
    expect(decideSshConnectRetry(n, b, a)).toBe(code);
  });

  it('three attempts with waits of 15 s and 30 s, at most 135 s in the worst case', () => {
    expect(SSH_CONNECT_MAX_ATTEMPTS).toBe(3);
    expect(SSH_CONNECT_WAITS_SECONDS).toEqual([15, 30]);
    const connectTimeout = 30;
    const worst =
      SSH_CONNECT_MAX_ATTEMPTS * connectTimeout +
      SSH_CONNECT_WAITS_SECONDS.reduce((sum, wait) => sum + wait, 0);
    expect(worst).toBe(135);
  });
});

describe('decideA1Probe (FC 108 T1.2, 16 rows)', () => {
  const T = true;
  const F = false;
  const rows = [
    [T, T, T, T, 'A1_CONFINED_OK'],
    [T, T, T, F, 'A1_PATH_ESCAPE_OR_DROP'],
    [T, T, F, T, 'A1_ROOT_LIST_FAILED'],
    [T, T, F, F, 'A1_ROOT_LIST_FAILED'],
    [T, F, T, T, 'A1_SHELL_OR_DROP_FATAL'],
    [T, F, T, F, 'A1_SHELL_OR_DROP_FATAL'],
    [T, F, F, T, 'A1_SHELL_OR_DROP_FATAL'],
    [T, F, F, F, 'A1_SHELL_OR_DROP_FATAL'],
    [F, T, T, T, 'A1_MASTER_NOT_ESTABLISHED'],
    [F, T, T, F, 'A1_MASTER_NOT_ESTABLISHED'],
    [F, T, F, T, 'A1_MASTER_NOT_ESTABLISHED'],
    [F, T, F, F, 'A1_MASTER_NOT_ESTABLISHED'],
    [F, F, T, T, 'A1_MASTER_NOT_ESTABLISHED'],
    [F, F, T, F, 'A1_MASTER_NOT_ESTABLISHED'],
    [F, F, F, T, 'A1_MASTER_NOT_ESTABLISHED'],
    [F, F, F, F, 'A1_MASTER_NOT_ESTABLISHED'],
  ] as const;

  it('covers every row of the table once, with one way to prove confinement', () => {
    expect(new Set(rows.map((row) => row.slice(0, 4).join())).size).toBe(16);
    expect(rows.filter((row) => row[4] === 'A1_CONFINED_OK')).toHaveLength(1);
  });

  it.each(rows)('M=%s S=%s L=%s E=%s → %s', (m, s, l, e, code) => {
    expect(decideA1Probe(m, s, l, e)).toBe(code);
  });
});

describe('the patterns deploy.yml greps (FC 108 T1.1 N, 1038_AN)', () => {
  it('are the classifier itself: every network text matches, every refusal wins', () => {
    const network = new RegExp(SSH_NETWORK_PATTERN, 'i');
    const refusal = new RegExp(SSH_REFUSAL_PATTERN, 'i');
    for (const text of [
      'Connection timed out',
      'Connection refused',
      'Connection reset by peer',
      'No route to host',
      'Network is unreachable',
      'Connection closed by remote host',
    ]) {
      expect(network.test(text)).toBe(true);
      expect(classifySshConnectError(255, text)).not.toBeNull();
    }
    expect(
      network.test('mux_client_request_session: read from master failed')
    ).toBe(false);
    expect(refusal.test('Host key verification failed.')).toBe(true);
    expect(
      classifySshConnectError(255, 'Permission denied. Connection timed out')
    ).toBeNull();
  });
});
