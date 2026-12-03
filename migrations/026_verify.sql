-- FC 086 F0 · Verification counters of migration 026 (the reason LATE_PAYMENT of a return).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 026 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 026: one check of reasons on order_returns (reason_checks 1) that admits
-- LATE_PAYMENT (late_payment_admitted 1), and no request with that reason yet.
SELECT
  (SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'order_returns'
      AND CONSTRAINT_NAME = 'ck_order_returns_reason') AS reason_checks,
  (SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'order_returns'
      AND CONSTRAINT_NAME = 'ck_order_returns_reason'
      AND CHECK_CLAUSE LIKE '%LATE_PAYMENT%') AS late_payment_admitted,
  (SELECT COUNT(*) FROM order_returns WHERE reason = 'LATE_PAYMENT') AS late_payment_returns;
