-- FC 126 F0 · Verification counters of migration 038 (cash back for a cancelled card, switched off).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 038 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 038: the four columns (exception_columns 4), the CHECK (checks 1), the
-- unique folio (unique_folio 1), the permission with its two grants (permissions 1, grants 2) and
-- no return marked as an exception (exceptions 0): every existing return keeps its values.
SELECT
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_returns'
      AND COLUMN_NAME IN ('cancelled_card_exception', 'terminal_rejection_ref',
        'exception_reason', 'signed_receipt_folio')) AS exception_columns,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'order_returns'
      AND CONSTRAINT_NAME = 'ck_order_returns_cancelled_card_exception') AS checks,
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_returns'
      AND INDEX_NAME = 'uq_order_returns_signed_folio' AND NON_UNIQUE = 0) AS unique_folio,
  (SELECT COUNT(*) FROM permissions WHERE id = 'returns:override_cancelled_card') AS permissions,
  (SELECT COUNT(*) FROM role_permissions
    WHERE permission_id = 'returns:override_cancelled_card') AS grants,
  (SELECT COUNT(*) FROM order_returns WHERE cancelled_card_exception = 1) AS exceptions;
