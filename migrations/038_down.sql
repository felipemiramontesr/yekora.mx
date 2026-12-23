-- Rollback of 038 (FC 126 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DELETE FROM role_permissions WHERE permission_id = 'returns:override_cancelled_card';
DELETE FROM permissions WHERE id = 'returns:override_cancelled_card';
ALTER TABLE order_returns
  DROP CONSTRAINT IF EXISTS ck_order_returns_cancelled_card_exception;
ALTER TABLE order_returns
  DROP KEY IF EXISTS uq_order_returns_signed_folio,
  DROP COLUMN IF EXISTS signed_receipt_folio,
  DROP COLUMN IF EXISTS exception_reason,
  DROP COLUMN IF EXISTS terminal_rejection_ref,
  DROP COLUMN IF EXISTS cancelled_card_exception;
