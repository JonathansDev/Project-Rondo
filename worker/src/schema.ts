import type { Db } from "./storage.ts";

// Every table the Durable Object keeps. Orders and menu items are stored as
// JSON documents next to the few columns that need to be searched or sorted.
const STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS auth_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sessions (" +
    "token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, needs_setup INTEGER NOT NULL, " +
    "created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS login_devices (" +
    "device_id TEXT PRIMARY KEY, failures INTEGER NOT NULL, locked_until INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS login_minutes (minute INTEGER PRIMARY KEY, failures INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS menu_items (id TEXT PRIMARY KEY, position INTEGER NOT NULL, data TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS orders (" +
    "id TEXT PRIMARY KEY, device_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, " +
    "data TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS orders_by_device ON orders (device_id)",
  "CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL)",
  // One row per accepted customer order in the last minute, keyed by the
  // hashed network it came from, for the per-address order limit.
  "CREATE TABLE IF NOT EXISTS network_orders (network_hash TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS network_orders_by_hash ON network_orders (network_hash, at)",
  "CREATE TABLE IF NOT EXISTS cash_settings (key TEXT PRIMARY KEY, value INTEGER)",
  "CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS audit_log (" +
    "seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT, at INTEGER NOT NULL, actor TEXT NOT NULL, " +
    "action TEXT NOT NULL, target_id TEXT, details TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS events (version INTEGER PRIMARY KEY, at INTEGER NOT NULL, summary TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS idempotency (" +
    "scope_key TEXT PRIMARY KEY, payload_hash TEXT NOT NULL, record TEXT NOT NULL, expires_at INTEGER NOT NULL)",
];

export function applySchema(db: Db): void {
  db.transaction(() => {
    for (const statement of STATEMENTS) {
      db.run(statement);
    }
  });
}
