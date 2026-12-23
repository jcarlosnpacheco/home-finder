import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export function openDatabase(dbPath: string): Database.Database {
  const isMemory = dbPath === ":memory:";
  if (!isMemory && !dbPath.startsWith("file:")) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);

  if (!isMemory) {
    db.pragma("journal_mode = WAL");
  }
  db.pragma("foreign_keys = ON");

  db.exec(`
      CREATE TABLE IF NOT EXISTS filters (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        max_monthly_payment REAL NOT NULL,
        interest_rate REAL,
        loan_type TEXT NOT NULL,
      max_hoa REAL,
      min_year_built INTEGER,
      min_beds INTEGER,
      paused INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS region_states (
      region_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS listings (
      id TEXT PRIMARY KEY,
      redfin_id TEXT,
      region_id TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      zip TEXT NOT NULL,
      price INTEGER NOT NULL,
      initial_price INTEGER NOT NULL,
      previous_price INTEGER,
      beds REAL,
      baths REAL,
      sqft INTEGER,
      year_built INTEGER,
      hoa_monthly REAL NOT NULL DEFAULT 0,
      redfin_url TEXT NOT NULL,
      zillow_url TEXT NOT NULL,
      property_type TEXT NOT NULL,
      status TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_notified_at TEXT,
      last_notified_price INTEGER,
      raw_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_listings_region_id ON listings(region_id);
    CREATE INDEX IF NOT EXISTS idx_listings_last_seen ON listings(last_seen_at);

    CREATE TABLE IF NOT EXISTS bot_status (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_poll_at TEXT,
      last_success_at TEXT,
      last_error TEXT,
      consecutive_blocks INTEGER NOT NULL DEFAULT 0,
      block_alert_sent INTEGER NOT NULL DEFAULT 0,
      last_poll_listings_count INTEGER NOT NULL DEFAULT 0,
      last_poll_alerts_count INTEGER NOT NULL DEFAULT 0
    );
  `);

  const nowIso = new Date().toISOString();

  db.prepare(
    `
    INSERT OR IGNORE INTO filters (
      id,
      max_monthly_payment,
      interest_rate,
      loan_type,
      max_hoa,
      min_year_built,
      min_beds,
      paused,
      updated_at
    ) VALUES (1, 3200, 6.0, 'fha', NULL, 2005, NULL, 0, ?)
  `
  ).run(nowIso);

  db.prepare(
    `
    INSERT OR IGNORE INTO bot_status (
      id,
      last_poll_at,
      last_success_at,
      last_error,
      consecutive_blocks,
      block_alert_sent,
      last_poll_listings_count,
      last_poll_alerts_count
    ) VALUES (1, NULL, NULL, NULL, 0, 0, 0, 0)
  `
  ).run();

  return db;
}
