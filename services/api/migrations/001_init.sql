-- Money is stored in fen (1 yuan = 100 fen) as integers. Never floats.
-- Times are UTC DATETIME(3). The server clock is the only clock that counts for billing.

CREATE TABLE users (
  id             BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  username       VARCHAR(32)  NOT NULL,
  password_hash  VARCHAR(255) NOT NULL,
  status         ENUM('active','disabled') NOT NULL DEFAULT 'active',
  balance_fen    BIGINT NOT NULL DEFAULT 0,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_users_username (username),
  CONSTRAINT ck_users_balance CHECK (balance_fen >= 0)
) ENGINE=InnoDB;

-- One row per signed-in device. Only the hash of the refresh token is stored.
CREATE TABLE devices (
  id                  BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id             BIGINT UNSIGNED NOT NULL,
  refresh_token_hash  CHAR(64) NOT NULL,
  label               VARCHAR(64) NOT NULL DEFAULT '',
  created_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  refresh_expires_at  DATETIME(3) NOT NULL,
  revoked_at          DATETIME(3) NULL,
  UNIQUE KEY uq_devices_refresh (refresh_token_hash),
  KEY ix_devices_user (user_id, revoked_at),
  CONSTRAINT fk_devices_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- An interview is running or ended; there is no pause. Billed per started minute since started_at.
CREATE TABLE interviews (
  id                  BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id             BIGINT UNSIGNED NOT NULL,
  device_id           BIGINT UNSIGNED NOT NULL,
  status              ENUM('active','ended') NOT NULL,
  started_at          DATETIME(3) NOT NULL,
  last_heartbeat_at   DATETIME(3) NOT NULL,
  billed_minutes      INT UNSIGNED NOT NULL DEFAULT 0,
  price_fen_per_min   INT UNSIGNED NOT NULL,
  ended_at            DATETIME(3) NULL,
  end_reason          ENUM('user','heartbeat_timeout','balance','logout','admin') NULL,
  -- Generated column: non-NULL only while running, so the unique key allows one open interview per user.
  open_user_id        BIGINT UNSIGNED AS (IF(status = 'ended', NULL, user_id)) STORED,
  UNIQUE KEY uq_interviews_one_open (open_user_id),
  KEY ix_interviews_user (user_id, started_at),
  KEY ix_interviews_open_hb (status, last_heartbeat_at),
  CONSTRAINT fk_interviews_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_interviews_device FOREIGN KEY (device_id) REFERENCES devices(id)
) ENGINE=InnoDB;

-- Append-only money ledger. users.balance_fen is updated in the same transaction as each row here.
CREATE TABLE ledger (
  id                 BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id            BIGINT UNSIGNED NOT NULL,
  amount_fen         BIGINT NOT NULL,
  balance_after_fen  BIGINT NOT NULL,
  kind               ENUM('topup','charge','refund','adjust') NOT NULL,
  interview_id       BIGINT UNSIGNED NULL,
  idempotency_key    VARCHAR(64) NULL,
  note               VARCHAR(255) NOT NULL DEFAULT '',
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_ledger_idem (user_id, idempotency_key),
  KEY ix_ledger_user (user_id, created_at),
  CONSTRAINT fk_ledger_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_ledger_interview FOREIGN KEY (interview_id) REFERENCES interviews(id)
) ENGINE=InnoDB;

-- Model usage reported by relay. For cost tracking only; does not touch user balances.
CREATE TABLE usage_events (
  id             BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  interview_id   BIGINT UNSIGNED NULL,
  task           VARCHAR(16) NOT NULL,
  model          VARCHAR(64) NOT NULL,
  tokens_in      INT UNSIGNED NOT NULL DEFAULT 0,
  tokens_out     INT UNSIGNED NOT NULL DEFAULT 0,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_usage_interview (interview_id),
  KEY ix_usage_user_time (user_id, created_at)
) ENGINE=InnoDB;

CREATE TABLE audit_log (
  id          BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  actor       VARCHAR(64) NOT NULL,
  action      VARCHAR(64) NOT NULL,
  target      VARCHAR(64) NOT NULL DEFAULT '',
  detail      JSON NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_audit_time (created_at)
) ENGINE=InnoDB;

-- Brute-force protection for login, keyed by username and by IP.
CREATE TABLE login_attempts (
  scope        VARCHAR(80) PRIMARY KEY,
  failures     INT UNSIGNED NOT NULL DEFAULT 0,
  window_start DATETIME(3) NOT NULL,
  locked_until DATETIME(3) NULL
) ENGINE=InnoDB;
