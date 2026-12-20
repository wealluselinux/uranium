import crypto from "node:crypto";
import express from "express";
import { getDb } from "./db.js";

const router = express.Router();

const SESSION_COOKIE_NAME = "uranium_session";
const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derivedKey = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derivedKey}`;
}

function verifyPassword(password, storedHash) {
  const parts = String(storedHash).split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derivedBuffer = crypto.scryptSync(password, salt, 64);
  const storedBuffer = Buffer.from(keyHex, "hex");
  if (derivedBuffer.length !== storedBuffer.length) return false;
  return crypto.timingSafeEqual(derivedBuffer, storedBuffer);
}

function setSessionCookie(res, token) {
  const isProd = process.env.NODE_ENV === "production";
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    maxAge: SESSION_DURATION_MS,
    path: "/",
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
}

async function createSession(userId) {
  const db = getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();

  await db.execute({
    sql: "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
    args: [token, userId, expiresAt],
  });

  return token;
}

export async function getUserFromRequest(req) {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token) return null;

  const db = getDb();
  const result = await db.execute({
    sql: `SELECT u.id, u.username, u.display_name, u.email, u.avatar_seed, u.status, u.created_at, s.expires_at
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token = ?`,
    args: [token],
  });

  if (result.rows.length === 0) return null;

  const row = result.rows[0];
  if (new Date(String(row.expires_at)).getTime() < Date.now()) {
    await db.execute({
      sql: "DELETE FROM sessions WHERE token = ?",
      args: [token],
    });
    return null;
  }

  return {
    id: String(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    email: String(row.email),
    avatarSeed: String(row.avatar_seed),
    status: String(row.status),
    createdAt: String(row.created_at),
  };
}

// POST /api/auth/signup
router.post("/signup", async (req, res) => {
  try {
    const rawUsername = String(req.body?.username || "").trim();
    const rawDisplayName = String(req.body?.displayName || "").trim();
    const rawEmail = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername)) {
      return res.status(400).json({
        error: "Username must be 3-24 characters using letters, numbers, or underscores.",
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return res.status(400).json({
        error: "Please enter a valid email address.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        error: "Password must be at least 8 characters long.",
      });
    }

    const displayName = rawDisplayName.slice(0, 32) || rawUsername;
    const db = getDb();

    const existing = await db.execute({
      sql: "SELECT id, username, email FROM users WHERE username = ? OR email = ? LIMIT 1",
      args: [rawUsername, rawEmail],
    });

    if (existing.rows.length > 0) {
      const match = existing.rows[0];
      if (String(match.email).toLowerCase() === rawEmail) {
        return res.status(409).json({ error: "An account with this email already exists." });
      }
      return res.status(409).json({ error: "That username is already taken." });
    }

    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(password);
    const seeds = ["lavender", "ocean", "sage", "cyan", "coral"];
    const avatarSeed = seeds[Math.floor(Math.random() * seeds.length)];

    await db.execute({
      sql: `INSERT INTO users (id, username, display_name, email, password_hash, avatar_seed)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [userId, rawUsername, displayName, rawEmail, passwordHash, avatarSeed],
    });

    const token = await createSession(userId);
    setSessionCookie(res, token);

    return res.status(201).json({
      user: {
        id: userId,
        username: rawUsername,
        displayName,
        email: rawEmail,
        avatarSeed,
        status: "online",
      },
    });
  } catch (err) {
    console.error("[auth/signup] error:", err);
    return res.status(500).json({ error: "Unable to create account right now. Please try again." });
  }
});

// POST /api/auth/login
router.post("/login", async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || "").trim();
    const password = String(req.body?.password || "");

    if (!identifier || !password) {
      return res.status(400).json({ error: "Enter your username or email and password." });
    }

    const db = getDb();
    const result = await db.execute({
      sql: `SELECT id, username, display_name, email, password_hash, avatar_seed, status
            FROM users
            WHERE email = ? OR username = ?
            LIMIT 1`,
      args: [identifier.toLowerCase(), identifier],
    });

    if (result.rows.length === 0) {
      return res.status(401).json({ error: "Invalid credentials. Check your username/email and password." });
    }

    const user = result.rows[0];
    const valid = verifyPassword(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Invalid credentials. Check your username/email and password." });
    }

    const token = await createSession(String(user.id));
    setSessionCookie(res, token);

    return res.json({
      user: {
        id: String(user.id),
        username: String(user.username),
        displayName: String(user.display_name),
        email: String(user.email),
        avatarSeed: String(user.avatar_seed),
        status: String(user.status),
      },
    });
  } catch (err) {
    console.error("[auth/login] error:", err);
    return res.status(500).json({ error: "Unable to sign in right now. Please try again." });
  }
});

// POST /api/auth/logout
router.post("/logout", async (req, res) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    if (token) {
      const db = getDb();
      await db.execute({
        sql: "DELETE FROM sessions WHERE token = ?",
        args: [token],
      });
    }
    clearSessionCookie(res);
    return res.json({ ok: true });
  } catch (err) {
    console.error("[auth/logout] error:", err);
    clearSessionCookie(res);
    return res.json({ ok: true });
  }
});

// GET /api/auth/me
router.get("/me", async (req, res) => {
  try {
    const user = await getUserFromRequest(req);
    if (!user) {
      return res.status(401).json({ authenticated: false, user: null });
    }
    return res.json({ authenticated: true, user });
  } catch (err) {
    console.error("[auth/me] error:", err);
    return res.status(500).json({ error: "Unable to verify session." });
  }
});

export default router;
