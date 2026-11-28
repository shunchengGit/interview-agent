-- Money is stored in fen (1 yuan = 100 fen) as integers. Never floats.
-- Times are UTC ISO-8601 strings. The server clock is the only clock that counts for billing.

CREATE TABLE users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  username       TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  balance_fen    INTEGER NOT NULL DEFAULT 0 CHECK (balance_fen >= 0),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE devices (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id             INTEGER NOT NULL REFERENCES users(id),
  refresh_token_hash  TEXT NOT NULL UNIQUE,
  label               TEXT NOT NULL DEFAULT '',
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  refresh_expires_at  TEXT NOT NULL,
  revoked_at          TEXT
);
CREATE INDEX ix_devices_user ON devices(user_id, revoked_at);

CREATE TABLE interviews (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id             INTEGER NOT NULL REFERENCES users(id),
  device_id           INTEGER NOT NULL REFERENCES devices(id),
  status              TEXT NOT NULL CHECK (status IN ('active','ended')),
  started_at          TEXT NOT NULL,
  last_heartbeat_at   TEXT NOT NULL,
  billed_minutes      INTEGER NOT NULL DEFAULT 0,
  price_fen_per_min   INTEGER NOT NULL,
  ended_at            TEXT,
  end_reason          TEXT CHECK (end_reason IN ('user','heartbeat_timeout','balance','logout','admin'))
);
CREATE UNIQUE INDEX uq_interviews_one_open ON interviews(user_id) WHERE status = 'active';
CREATE INDEX ix_interviews_user ON interviews(user_id, started_at);
CREATE INDEX ix_interviews_open_hb ON interviews(status, last_heartbeat_at);

CREATE TABLE ledger (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id            INTEGER NOT NULL REFERENCES users(id),
  amount_fen         INTEGER NOT NULL,
  balance_after_fen  INTEGER NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('topup','charge','refund','adjust')),
  interview_id       INTEGER REFERENCES interviews(id),
  idempotency_key    TEXT,
  note               TEXT NOT NULL DEFAULT '',
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX ix_ledger_user ON ledger(user_id, created_at);

CREATE TABLE usage_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL,
  interview_id   INTEGER,
  task           TEXT NOT NULL,
  model          TEXT NOT NULL,
  tokens_in      INTEGER NOT NULL DEFAULT 0,
  tokens_out     INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_usage_interview ON usage_events(interview_id);
CREATE INDEX ix_usage_user_time ON usage_events(user_id, created_at);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  target      TEXT NOT NULL DEFAULT '',
  detail      TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_audit_time ON audit_log(created_at);

CREATE TABLE login_attempts (
  scope        TEXT PRIMARY KEY,
  failures     INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL,
  locked_until TEXT
);
