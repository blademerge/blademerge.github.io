CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  platform TEXT NOT NULL,
  nickname TEXT,
  reward_code TEXT UNIQUE NOT NULL,
  claimed INTEGER DEFAULT 0,
  claimed_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_registrations_reward_code ON registrations(reward_code);
CREATE INDEX IF NOT EXISTS idx_registrations_platform ON registrations(platform);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS testers (
  tester_code TEXT PRIMARY KEY,
  early_access_email TEXT,
  first_seen_utc TEXT NOT NULL,
  last_seen_utc TEXT NOT NULL,
  active_days_json TEXT NOT NULL DEFAULT '[]',
  total_merges INTEGER NOT NULL DEFAULT 0,
  sessions_count INTEGER NOT NULL DEFAULT 0,
  app_version TEXT,
  is_completed INTEGER NOT NULL DEFAULT 0,
  reward_claimed INTEGER NOT NULL DEFAULT 0,
  claimed_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_testers_email ON testers(early_access_email);

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tester_code TEXT,
  category TEXT NOT NULL DEFAULT 'general',
  message TEXT NOT NULL,
  app_version TEXT,
  device_info TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback(created_at);

CREATE TABLE IF NOT EXISTS page_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  source TEXT,
  referrer TEXT,
  device_type TEXT,
  visitor_hash TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_page_events_type_date ON page_events(event_type, created_at);
