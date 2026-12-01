-- Rollback of 024 (FC 084 F1). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. It removes the adjustments the migration wrote, and nothing else.

DELETE FROM inventory_movements
  WHERE reason = 'Cuadre de transicion tras despliegue FC 084' AND actor_user_id IS NULL;
