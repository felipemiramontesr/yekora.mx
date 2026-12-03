-- Rollback of 026 (FC 086 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration. A request with the reason LATE_PAYMENT makes this rollback fail on
-- purpose: the narrower check cannot hold it.

ALTER TABLE order_returns
  DROP CONSTRAINT IF EXISTS ck_order_returns_reason,
  ADD CONSTRAINT ck_order_returns_reason
    CHECK (reason IN ('DEFECT', 'NOT_AS_DESCRIBED', 'CHANGED_MIND'));
