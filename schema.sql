-- Cloudflare D1 schema for the ZMB Tools bot platform.
-- Apply with: wrangler d1 execute zmb-bots --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS bots (
  key TEXT PRIMARY KEY,
  token TEXT,
  username TEXT,
  kind TEXT DEFAULT 'saver',
  lang TEXT DEFAULT 'en',
  name TEXT,
  enabled INTEGER DEFAULT 1,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS users (
  bot_key TEXT,
  chat_id INTEGER,
  lang TEXT DEFAULT 'en',
  created_at INTEGER,
  last_seen INTEGER,
  day TEXT,
  day_count INTEGER DEFAULT 0,
  referred_by INTEGER,
  ref_src TEXT,
  lang_chosen INTEGER DEFAULT 0,
  PRIMARY KEY (bot_key, chat_id)
);

CREATE TABLE IF NOT EXISTS counters (
  bot_key TEXT,
  day TEXT,
  metric TEXT,
  n INTEGER DEFAULT 0,
  PRIMARY KEY (bot_key, day, metric)
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_key TEXT,
  ts INTEGER,
  chat_id INTEGER,
  platform TEXT,
  ok INTEGER,
  ms INTEGER,
  kind TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);

CREATE TABLE IF NOT EXISTS config (
  bot_key TEXT,
  k TEXT,
  v TEXT,
  PRIMARY KEY (bot_key, k)
);

CREATE TABLE IF NOT EXISTS chat_sponsor (
  chat_id TEXT PRIMARY KEY,
  text_ar TEXT,
  text_en TEXT,
  url TEXT,
  btn_ar TEXT,
  btn_en TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS tasbih (
  bot_key TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  day TEXT,
  streak INTEGER NOT NULL DEFAULT 0,
  last_day TEXT,
  updated_at INTEGER,
  remind_hm TEXT,
  last_remind_day TEXT,
  PRIMARY KEY (bot_key, chat_id)
);

CREATE TABLE IF NOT EXISTS zakhrafa (
  bot_key TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  last_text TEXT,
  updated_at INTEGER,
  PRIMARY KEY (bot_key, chat_id)
);

CREATE TABLE IF NOT EXISTS movie_watches (
  bot_key TEXT,
  chat_id INTEGER,
  movie_id INTEGER,
  media_type TEXT,
  title TEXT,
  lang TEXT,
  base TEXT,
  created_at INTEGER,
  checked_at INTEGER,
  PRIMARY KEY (bot_key, chat_id, movie_id)
);
CREATE INDEX IF NOT EXISTS idx_movie_watches_check ON movie_watches(checked_at);
