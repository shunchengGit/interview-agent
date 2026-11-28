-- Daily model usage reported by the relay (POST /internal/usage), one row per user per UTC day.
-- For cost tracking and fair-use caps only; it never touches a user's balance.
CREATE TABLE usage_daily (
  day         TEXT NOT NULL,
  user_id     INTEGER NOT NULL,
  requests    INTEGER NOT NULL DEFAULT 0,
  tokens      INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (day, user_id)
);
CREATE INDEX ix_usage_daily_user ON usage_daily(user_id, day);
