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

function fallbackSlug(name, id) {
  const base = String(name || "server")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-\s]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  const suffix = String(id || "").replace(/[^a-z0-9]/gi, "").slice(0, 4).toLowerCase() || "srv";
  return base.length >= 3 ? `${base}-${suffix}` : `server-${suffix}`;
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
      `CREATE TABLE IF NOT EXISTS friendships (
        id TEXT PRIMARY KEY,
        requester_id TEXT NOT NULL,
        addressee_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (requester_id, addressee_id),
        FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (addressee_id) REFERENCES users(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        actor_id TEXT,
        reference_id TEXT,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        icon_url TEXT NOT NULL DEFAULT '',
        icon_seed TEXT NOT NULL DEFAULT 'sage',
        banner_url TEXT NOT NULL DEFAULT '',
        invite_slug TEXT NOT NULL DEFAULT '',
        invite_code TEXT NOT NULL UNIQUE,
        owner_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS server_members (
        server_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        joined_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (server_id, user_id),
        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY,
        server_id TEXT NOT NULL,
        name TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL DEFAULT 'text',
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        author_id TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
        FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS direct_messages (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)`,
      `CREATE INDEX IF NOT EXISTS idx_friendships_requester ON friendships(requester_id)`,
      `CREATE INDEX IF NOT EXISTS idx_friendships_addressee ON friendships(addressee_id)`,
      `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_server_members_user ON server_members(user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_channels_server ON channels(server_id, position)`,
      `CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_dm_pair ON direct_messages(sender_id, recipient_id, created_at)`,
    ],
    "write"
  );

  // Safe migrations for existing Turso databases
  await ensureColumn(db, "users", "avatar_url TEXT NOT NULL DEFAULT ''");
  await ensureColumn(db, "users", "bio TEXT NOT NULL DEFAULT ''");
  await ensureColumn(db, "servers", "banner_url TEXT NOT NULL DEFAULT ''");
  await ensureColumn(db, "servers", "invite_slug TEXT NOT NULL DEFAULT ''");

  // Backfill invite_slug for any pre-existing servers created before v0.4
  const missingSlugs = await db.execute(
    `SELECT id, name FROM servers WHERE invite_slug IS NULL OR invite_slug = ''`
  );
  for (const row of missingSlugs.rows) {
    const slug = fallbackSlug(row.name, row.id);
    await db.execute({
      sql: `UPDATE servers SET invite_slug = ? WHERE id = ?`,
      args: [slug, String(row.id)],
    });
  }

  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_servers_invite_slug ON servers(invite_slug) WHERE invite_slug != ''`
  );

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
