import crypto from "node:crypto";
import express from "express";
import { getDb } from "./db.js";

const router = express.Router();

export const SESSION_COOKIE_NAME = "uranium_session";
const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
export const VALID_SEEDS = new Set(["sage", "lavender", "ocean", "cyan", "coral"]);
const MAX_IMAGE_DATA_URL_LENGTH = 350_000; // ~250KB base64 image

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

function validatePasswordStrength(password) {
  if (password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  if (!/[A-Z]/.test(password)) {
    return "Password must include at least one uppercase letter.";
  }
  if (!/[0-9]/.test(password)) {
    return "Password must include at least one number.";
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return "Password must include at least one special character.";
  }
  return null;
}

export function sanitizeImageDataUrl(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url) return "";
  if (url.length > MAX_IMAGE_DATA_URL_LENGTH) {
    return null;
  }
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url)) {
    return null;
  }
  return url;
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

export async function getUserFromToken(token) {
  if (!token) return null;

  const db = getDb();
  const result = await db.execute({
    sql: `SELECT u.id, u.username, u.display_name, u.email, u.avatar_seed, u.avatar_url, u.bio, u.status, u.created_at, s.expires_at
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
    avatarSeed: String(row.avatar_seed || "sage"),
    avatarUrl: String(row.avatar_url || ""),
    bio: String(row.bio || ""),
    status: String(row.status || "online"),
    createdAt: String(row.created_at),
  };
}

export async function getUserFromRequest(req) {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  return getUserFromToken(token);
}

export async function requireAuth(req, res, next) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required." });
    }
    req.user = user;
    return next();
  } catch (err) {
    console.error("[requireAuth] error:", err);
    return res.status(500).json({ error: "Unable to verify session." });
  }
}

// POST /api/auth/check — live email or username availability check for multi-step signup
router.post("/check", async (req, res) => {
  try {
    const db = getDb();

    if (typeof req.body?.email === "string") {
      const email = req.body.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ available: false, error: "Please enter a valid email address." });
      }
      const existing = await db.execute({
        sql: "SELECT id FROM users WHERE email = ? LIMIT 1",
        args: [email],
      });
      if (existing.rows.length > 0) {
        return res.json({ available: false, error: "An account with this email already exists." });
      }
      return res.json({ available: true });
    }

    if (typeof req.body?.username === "string") {
      const username = req.body.username.trim();
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
        return res.status(400).json({
          available: false,
          error: "Username must be 3-24 characters using letters, numbers, or underscores.",
        });
      }
      const existing = await db.execute({
        sql: "SELECT id FROM users WHERE username = ? LIMIT 1",
        args: [username],
      });
      if (existing.rows.length > 0) {
        return res.json({ available: false, error: "That username is already taken." });
      }
      return res.json({ available: true });
    }

    return res.status(400).json({ available: false, error: "Provide an email or username to check." });
  } catch (err) {
    console.error("[auth/check] error:", err);
    return res.status(500).json({ available: false, error: "Unable to verify availability right now." });
  }
});

// POST /api/auth/signup
router.post("/signup", async (req, res) => {
  try {
    const rawUsername = String(req.body?.username || "").trim();
    const rawDisplayName = String(req.body?.displayName || "").trim();
    const rawEmail = String(req.body?.email || "").trim().toLowerCase();
    const rawBio = String(req.body?.bio || "").trim().slice(0, 160);
    const rawSeed = String(req.body?.avatarSeed || "sage").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const confirmPassword =
      typeof req.body?.confirmPassword === "string" ? req.body.confirmPassword : null;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(rawUsername)) {
      return res.status(400).json({
        error: "Username must be 3-24 characters using letters, numbers, or underscores.",
      });
    }

    const passwordError = validatePasswordStrength(password);
    if (passwordError) {
      return res.status(400).json({ error: passwordError });
    }

    if (confirmPassword !== null && confirmPassword !== password) {
      return res.status(400).json({ error: "Passwords do not match." });
    }

    const avatarUrl = sanitizeImageDataUrl(req.body?.avatarUrl);
    if (avatarUrl === null) {
      return res.status(400).json({
        error: "Profile picture must be a valid image under 250KB.",
      });
    }

    const displayName = rawDisplayName.slice(0, 32) || rawUsername;
    const avatarSeed = VALID_SEEDS.has(rawSeed) ? rawSeed : "sage";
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

    await db.execute({
      sql: `INSERT INTO users (id, username, display_name, email, password_hash, avatar_seed, avatar_url, bio)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [userId, rawUsername, displayName, rawEmail, passwordHash, avatarSeed, avatarUrl, rawBio],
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
        avatarUrl,
        bio: rawBio,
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
      sql: `SELECT id, username, display_name, email, password_hash, avatar_seed, avatar_url, bio, status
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
        avatarSeed: String(user.avatar_seed || "sage"),
        avatarUrl: String(user.avatar_url || ""),
        bio: String(user.bio || ""),
        status: String(user.status || "online"),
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
