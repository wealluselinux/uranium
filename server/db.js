import { createClient } from "@libsql/client";

let dbClient = null;
let initialized = false;

export function getDb() {
  if (dbClient) return dbClient;

  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url) {
    throw new Error(
      "Missing TURSO_DATABASE_URL environment variable. Set it in Render or your local .env file."
    );
  }

  dbClient = createClient({
    url,
    authToken: authToken || undefined,
  });

  return dbClient;
}

async function ensureColumn(db, table, columnDef) {
  try {
    await db.execute(`ALTER TABLE ${table} ADD COLUMN ${columnDef}`);
  } catch (err) {
    const msg = String(err?.message || "").toLowerCase();
    if (!msg.includes("duplicate column name")) {
      throw err;
    }
  }
}

export async function initDatabase() {
  const db = getDb();

  await db.batch(
    [
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        avatar_seed TEXT NOT NULL DEFAULT 'sage',
        avatar_url TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'online',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)`,
    ],
    "write"
  );

  // Safe migrations for existing Turso databases created before v0.2
  await ensureColumn(db, "users", "avatar_url TEXT NOT NULL DEFAULT ''");
  await ensureColumn(db, "users", "bio TEXT NOT NULL DEFAULT ''");

  initialized = true;
  return true;
}

export async function checkDatabaseHealth() {
  const db = getDb();
  const res = await db.execute("SELECT 1 AS ok");
  return {
    connected: res.rows.length > 0,
    initialized,
  };
}
