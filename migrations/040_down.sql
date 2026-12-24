-- Rollback of 040 (FC 127 F1). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back: it restores the encrypted backup taken before it.
--
-- A guard runs before anything changes: with more than one till open the old key, one open shift
-- for the whole company, cannot come back, so the rollback stops with SQLSTATE 45000. What 040
-- filled or squared stays: it is the truth with or without the constraint.

BEGIN NOT ATOMIC
  IF (SELECT COUNT(*) FROM pos_shifts WHERE status = 'OPEN') > 1 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = '040_down: more than one till shift is open';
  END IF;
END;

ALTER TABLE pos_shifts
  ADD UNIQUE KEY IF NOT EXISTS uq_pos_shifts_single_open (open_marker),
  DROP KEY IF EXISTS uq_pos_shifts_open_per_location,
  MODIFY COLUMN location_id INT UNSIGNED NULL;
ALTER TABLE inventory_movements MODIFY COLUMN location_id INT UNSIGNED NULL;
ALTER TABLE order_returns MODIFY COLUMN location_id INT UNSIGNED NULL;
ALTER TABLE orders MODIFY COLUMN location_id INT UNSIGNED NULL;
