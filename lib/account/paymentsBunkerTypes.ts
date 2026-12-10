/**
 * Contract of the payments mode switch (FC 075, K-75 second part): the owner or an administrator
 * asks for the change, the owner alone confirms it with the canonical phrase and the second
 * factor, and the confirmation records an approval the start of the API demands. Zod only, so the
 * browser can share it (ADR 0008). No secret of a processor and no one-time code is ever answered.
 *
 * @module
 */
import { z } from 'zod';

const mode = z.enum(['sandbox', 'live']);

/** `POST /v1/admin/payments/mode/prepare`: the mode asked for, and why. */
export const paymentModePrepareSchema = z.strictObject({
  targetMode: mode,
  reason: z.string().trim().min(1).max(255),
});

/** The ticket of a request: what the owner confirms within ten minutes. */
export const paymentModeTicketSchema = z.strictObject({
  challengeId: z.string(),
  targetMode: mode,
  expiresAt: z.string(),
});

/** `POST /v1/admin/payments/mode/confirm`: the ticket, the phrase and the code of the app. */
export const paymentModeConfirmSchema = z.strictObject({
  challengeId: z.string().regex(/^[0-9a-f]{64}$/),
  confirmationPhrase: z.string().max(64),
  totpCode: z.string().regex(/^\d{6}$/),
});

/**
 * One ticket of the switch as the operations console shows it (FC 099 T2.1): who asked and who
 * confirmed by their names, never an e-mail, a phone, an address of the network or the challenge.
 * The moments are ISO 8601; the ones a ticket has not reached are null.
 */
const paymentModeHistoryTicketSchema = z.strictObject({
  id: z.number().int(),
  targetMode: mode,
  status: z.enum(['PENDING', 'CONSUMED', 'EXPIRED', 'FAILED']),
  reason: z.string(),
  requestedBy: z.string(),
  confirmedBy: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  consumedAt: z.string().nullable(),
  approvalExpiresAt: z.string().nullable(),
  activatedAt: z.string().nullable(),
});

/**
 * `GET /v1/admin/payments/mode/history` (FC 099 F0): the mode this API runs, the approval still
 * waiting for its redeploy, and the latest ten tickets, newest first. `pendingDeployment` is the
 * latest approval when it names another mode, was never started and has not run out: the one the
 * start of the API would demand (services/paymentsModeGate.ts).
 */
export const paymentModeHistorySchema = z.strictObject({
  currentMode: mode,
  pendingDeployment: z
    .strictObject({ targetMode: mode, approvalExpiresAt: z.string() })
    .nullable(),
  tickets: z.array(paymentModeHistoryTicketSchema).max(10),
});

/** The answer of the history, as a type. */
export type PaymentModeHistory = z.infer<typeof paymentModeHistorySchema>;

/** An approval recorded: the operator then changes the mode in the environment and redeploys. */
export const paymentModeApprovalSchema = z.strictObject({
  code: z.literal('SWITCH_PERMITTED'),
  targetMode: mode,
  /** The moment by which the approved mode must be started to stay approved, ISO 8601. */
  approvalExpiresAt: z.string(),
});
