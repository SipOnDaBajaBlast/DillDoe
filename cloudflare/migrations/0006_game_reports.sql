-- Store "Not loading?" reports from play pages for the admin page.
-- The Worker adds this table and its indexes automatically when it reaches the
-- database; this file is for manual runs against an existing D1 database.

CREATE TABLE IF NOT EXISTS game_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  game_title TEXT,
  problem TEXT NOT NULL,
  details TEXT,
  player_id TEXT,
  ip_hash TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS game_reports_created_at ON game_reports (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS game_reports_ip_hash ON game_reports (ip_hash, created_at);
