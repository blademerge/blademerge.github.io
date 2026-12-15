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
