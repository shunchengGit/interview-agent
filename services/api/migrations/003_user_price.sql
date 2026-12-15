-- Per-user pricing override in fen/min (NULL = use server default).
ALTER TABLE users ADD COLUMN price_fen_per_min INTEGER CHECK (price_fen_per_min IS NULL OR price_fen_per_min > 0);
