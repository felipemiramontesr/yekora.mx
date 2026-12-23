-- 038 · V0.168.0 · FC 126 F0 · 2026-12-23 · Cash back for a cancelled card, built and switched off (K-130).
--
-- Adds to order_returns what the exception of T1.3 must prove, all of it or none of it:
--   cancelled_card_exception   1 when a sale charged on the terminal was paid back in cash because
--                              the card no longer exists; 0 for every other return
--   terminal_rejection_ref     the reference of the refund the terminal refused first
--   exception_reason           why the exception was made
--   signed_receipt_folio       the folio of the paper receipt the client signed, never repeated
--   the permission returns:override_cancelled_card, granted to owner and admin.
--
-- ck_order_returns_cancelled_card_exception refuses a half-recorded exception and one not paid in
-- cash. Only the folio of the signed paper is kept: no personal data enters the database. Every
-- existing return keeps cancelled_card_exception = 0 and the three columns NULL. The API still
-- refuses the exception until TERMINAL_CANCELLED_CARD_CASH_ENABLED is true.
-- Idempotent (DB_LAW): IF NOT EXISTS, IF EXISTS and INSERT IGNORE.

ALTER TABLE order_returns
  ADD COLUMN IF NOT EXISTS cancelled_card_exception TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS terminal_rejection_ref VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS exception_reason VARCHAR(300) NULL,
  ADD COLUMN IF NOT EXISTS signed_receipt_folio VARCHAR(64) NULL,
  ADD UNIQUE KEY IF NOT EXISTS uq_order_returns_signed_folio (signed_receipt_folio);

ALTER TABLE order_returns
  DROP CONSTRAINT IF EXISTS ck_order_returns_cancelled_card_exception,
  ADD CONSTRAINT ck_order_returns_cancelled_card_exception CHECK (
    (cancelled_card_exception = 0
      AND terminal_rejection_ref IS NULL
      AND exception_reason IS NULL
      AND signed_receipt_folio IS NULL)
    OR (cancelled_card_exception = 1
      AND refund_method IS NOT NULL AND refund_method = 'CASH'
      AND terminal_rejection_ref IS NOT NULL AND terminal_rejection_ref <> ''
      AND exception_reason IS NOT NULL AND exception_reason <> ''
      AND signed_receipt_folio IS NOT NULL AND signed_receipt_folio <> '')
  );

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('returns:override_cancelled_card', 'returns', 'Autorizar un reembolso en efectivo de un cobro con terminal cuando la tarjeta del cliente fue cancelada.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'returns:override_cancelled_card' FROM roles r WHERE r.id IN ('owner', 'admin');
