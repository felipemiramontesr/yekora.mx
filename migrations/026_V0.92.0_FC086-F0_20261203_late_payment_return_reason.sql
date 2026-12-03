-- 026 · V0.92.0 · FC 086 F0 · 2026-12-03 · A return reason for a late payment.
--
-- A payment that arrives on an expired or cancelled order goes to NEEDS_REVIEW. When the store
-- does not accept it, the money goes back through the board of returns with its four eyes
-- (FC 071/073): one operator prepares the refund, another confirms it. Such a request carries the
-- reason LATE_PAYMENT, which the check of order_returns did not admit until now.
--
-- Only widens ck_order_returns_reason: no column, no table, no data. The buyer's own return form
-- still offers the three reasons it always did (lib/account/returnTypes.ts).
-- Idempotent (DB_LAW): DROP CONSTRAINT IF EXISTS, then the wider check.

ALTER TABLE order_returns
  DROP CONSTRAINT IF EXISTS ck_order_returns_reason,
  ADD CONSTRAINT ck_order_returns_reason
    CHECK (reason IN ('DEFECT', 'NOT_AS_DESCRIBED', 'CHANGED_MIND', 'LATE_PAYMENT'));
