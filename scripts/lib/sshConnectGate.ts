/**
 * FC 108 (K-110) · The SSH road to Hostinger: when a failed connection may be retried, and when
 * the A1 confinement probe has really proved the deploy key is confined.
 *
 * deploy.yml opens one ControlMaster connection before the A1 probe and the rsync, up to
 * {@link SSH_CONNECT_MAX_ATTEMPTS} times, and every check then travels inside it. Runs 50192166720
 * and 50213199178 showed the two faults this closes: a connection that timed out left no network
 * marker, so deploy-retry never re-ran the job; and the A1 probe took a timed-out `ls ~` for "no
 * shell" and an empty escape listing for "confined" (analysis 1032_AN).
 *
 * The workflow mirrors {@link decideSshConnectRetry} (T1.1) and {@link decideA1Probe} (T1.2) in
 * bash, and the A08 rule r) (workflowGuards.ts) holds it to that shape; `waitForApi.ts --ssh-exit`
 * runs {@link classifySshConnectError} and T1.1 on the real exit code and stderr to leave the marker.
 *
 * @module
 */

/** How many times the master connection is opened before the job gives up (T1.1 A). */
export const SSH_CONNECT_MAX_ATTEMPTS = 3;

/** The waits, in seconds, after the first and the second failed attempt. */
export const SSH_CONNECT_WAITS_SECONDS = [15, 30] as const;

/** Why the SSH connection to Hostinger failed on the network. */
export type SshConnectReason =
  'HOSTINGER_SSH_TIMEOUT' | 'HOSTINGER_SSH_REFUSED';

/** ssh's own exit code: the connection itself failed, not the command it ran. */
const SSH_CONNECTION_FAILED = 255;

/**
 * A refusal that no retry can fix: the host key, the credentials or the A1 guard itself. Kept as
 * text so deploy.yml greps the very same alternation (A08 r holds it to this constant, 1038_AN).
 */
export const SSH_REFUSAL_PATTERN =
  'Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|Permission denied|Authentication failed|FATAL A1';

/** The connection never answered in time. */
const TIMEOUT_PATTERN = 'timed out';

/** The connection was refused, reset or had no route. */
const REFUSED_PATTERN =
  'Connection refused|Connection reset by peer|No route to host|Network is unreachable|Connection closed by remote host';

/**
 * Every transport message of T1.1 N, as the text deploy.yml greps before it retries; anything
 * else ssh reports with 255 is not retried (1038_AN).
 */
export const SSH_NETWORK_PATTERN = `${TIMEOUT_PATTERN}|${REFUSED_PATTERN}`;

const NOT_THE_NETWORK = new RegExp(SSH_REFUSAL_PATTERN, 'i');
const TIMED_OUT = new RegExp(TIMEOUT_PATTERN, 'i');
const REFUSED = new RegExp(REFUSED_PATTERN, 'i');

/**
 * Says whether a failed ssh or rsync call failed on the network (T1.1 N), and how.
 *
 * Only ssh's own exit code 255 with a known transport message counts; a host key or credential
 * refusal never does, even with 255, because retrying it would only hide the attack or the fault.
 *
 * @param exitCode - The exit code of ssh or rsync, as a number or as the text bash hands over.
 * @param stderr - What the call printed on stderr.
 * @returns The reason, or `null` when it is not a transient network failure.
 */
export function classifySshConnectError(
  exitCode: number | string,
  stderr: string
): SshConnectReason | null {
  if (Number(exitCode) !== SSH_CONNECTION_FAILED) return null;
  if (NOT_THE_NETWORK.test(stderr)) return null;
  if (TIMED_OUT.test(stderr)) return 'HOSTINGER_SSH_TIMEOUT';
  if (REFUSED.test(stderr)) return 'HOSTINGER_SSH_REFUSED';
  return null;
}

/** The verdict of T1.1 on one failed connection. */
export type SshConnectRetryCode =
  | 'SSH_RETRY_CONNECT'
  | 'SSH_NETWORK_EXHAUSTED_MARK'
  | 'SSH_POST_TRANSFER_NO_RETRY'
  | 'SSH_NON_NETWORK_FATAL';

/**
 * T1.1 · HostingerSshConnectRetryGate(N, B, A): the connection is opened again only when it
 * failed on the network (N), before any rsync byte moved (B), with attempts left (A).
 *
 * @param transientNet - N: {@link classifySshConnectError} found a network failure.
 * @param beforeTransfer - B: the failure came before the rsync transfer started.
 * @param attemptsLeft - A: fewer than {@link SSH_CONNECT_MAX_ATTEMPTS} attempts were made.
 * @returns `SSH_RETRY_CONNECT` only for N ∧ B ∧ A; the marker is left only on N ∧ B ∧ ¬A.
 */
export function decideSshConnectRetry(
  transientNet: boolean,
  beforeTransfer: boolean,
  attemptsLeft: boolean
): SshConnectRetryCode {
  if (!transientNet) return 'SSH_NON_NETWORK_FATAL';
  if (!beforeTransfer) return 'SSH_POST_TRANSFER_NO_RETRY';
  if (!attemptsLeft) return 'SSH_NETWORK_EXHAUSTED_MARK';
  return 'SSH_RETRY_CONNECT';
}

/** The verdict of T1.2 on the A1 confinement probe. */
export type A1ProbeCode =
  | 'A1_CONFINED_OK'
  | 'A1_MASTER_NOT_ESTABLISHED'
  | 'A1_SHELL_OR_DROP_FATAL'
  | 'A1_ROOT_LIST_FAILED'
  | 'A1_PATH_ESCAPE_OR_DROP';

/**
 * T1.2 · HostingerA1ProbeGate(M, S, L, E): the deploy key is proved confined only when every check
 * ran over a live master connection; a check that never reached Hostinger proves nothing.
 *
 * @param masterAlive - M: the master connection answers `ssh -O check` before and during A1.
 * @param shellRejected - S: `ls ~` exited with neither 0 (a shell) nor 255 (no connection).
 * @param rootListed - L: `rsync --list-only ./` exited 0 with the master alive.
 * @param escapeClean - E: `../` and `/` listed nothing above public_html, with the master alive.
 * @returns `A1_CONFINED_OK` only for M ∧ S ∧ L ∧ E.
 */
export function decideA1Probe(
  masterAlive: boolean,
  shellRejected: boolean,
  rootListed: boolean,
  escapeClean: boolean
): A1ProbeCode {
  if (!masterAlive) return 'A1_MASTER_NOT_ESTABLISHED';
  if (!shellRejected) return 'A1_SHELL_OR_DROP_FATAL';
  if (!rootListed) return 'A1_ROOT_LIST_FAILED';
  if (!escapeClean) return 'A1_PATH_ESCAPE_OR_DROP';
  return 'A1_CONFINED_OK';
}
