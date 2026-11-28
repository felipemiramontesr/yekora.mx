-- 022 · V0.65.0 · FC 080 F0 · 2026-11-28 · Privacy preferences of an account (LFPDPPP).
--
-- One row per account that has said something about marketing mail. No row means no consent: the
-- store never assumes it (T2.3). The row keeps when and from which address the person answered,
-- and goes away with the account (ON DELETE CASCADE).
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS user_privacy_preferences (
  user_id CHAR(36) NOT NULL,
  marketing_opt_in TINYINT(1) NOT NULL DEFAULT 0,
  marketing_consent_at DATETIME NULL,
  marketing_consent_ip VARCHAR(45) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_user_privacy_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_user_privacy_opt_in CHECK (marketing_opt_in IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
