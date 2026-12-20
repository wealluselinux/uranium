import crypto from "node:crypto";
import express from "express";
import { getDb } from "./db.js";
import { requireAuth, sanitizeImageDataUrl, VALID_SEEDS } from "./auth.js";
import { broadcastToUsers, isUserOnline } from "./realtime.js";

const router = express.Router();
router.use(requireAuth);

const VALID_CHANNEL_TYPES = new Set(["text", "announcement", "forum"]);

function generateInviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "UR-";
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

function slugifyChannelName(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-\s_]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
}

async function getServerMemberIds(serverId) {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT user_id FROM server_members WHERE server_id = ?`,
    args: [serverId],
  });
  return res.rows.map((r) => String(r.user_id));
}

async function getUserMembership(serverId, userId) {
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT role FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1`,
    args: [serverId, userId],
  });
  return res.rows.length > 0 ? String(res.rows[0].role) : null;
}

// GET /api/servers — list all servers user belongs to with their channels
router.get("/servers", async (req, res) => {
  try {
    const db = getDb();
    const me = req.user.id;

    const serverRes = await db.execute({
      sql: `SELECT
              s.id,
              s.name,
              s.description,
              s.icon_url,
              s.icon_seed,
              s.invite_code,
              s.owner_id,
              s.created_at,
              sm.role,
              (SELECT COUNT(*) FROM server_members sm2 WHERE sm2.server_id = s.id) AS member_count
            FROM servers s
            JOIN server_members sm ON sm.server_id = s.id
            WHERE sm.user_id = ?
            ORDER BY sm.joined_at ASC`,
      args: [me],
    });

    if (serverRes.rows.length === 0) {
      return res.json({ servers: [] });
    }

    const serverIds = serverRes.rows.map((r) => String(r.id));
    const placeholders = serverIds.map(() => "?").join(",");

    const channelRes = await db.execute({
      sql: `SELECT id, server_id, name, topic, type, position, created_at
            FROM channels
            WHERE server_id IN (${placeholders})
            ORDER BY position ASC, created_at ASC`,
      args: serverIds,
    });

    const channelsByServer = new Map();
    for (const ch of channelRes.rows) {
      const sid = String(ch.server_id);
      if (!channelsByServer.has(sid)) channelsByServer.set(sid, []);
      channelsByServer.get(sid).push({
        id: String(ch.id),
        serverId: sid,
        name: String(ch.name),
        topic: String(ch.topic || ""),
        type: String(ch.type || "text"),
        position: Number(ch.position || 0),
      });
    }

    const servers = serverRes.rows.map((s) => ({
      id: String(s.id),
      name: String(s.name),
      description: String(s.description || ""),
      iconUrl: String(s.icon_url || ""),
      iconSeed: String(s.icon_seed || "sage"),
      inviteCode: String(s.invite_code),
      ownerId: String(s.owner_id),
      role: String(s.role),
      memberCount: Number(s.member_count || 1),
      channels: channelsByServer.get(String(s.id)) || [],
    }));

    return res.json({ servers });
  } catch (err) {
    console.error("[servers/list] error:", err);
    return res.status(500).json({ error: "Unable to load servers." });
  }
});

// POST /api/servers — create a new server with picture, name, description, and initial channel
router.post("/servers", async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const description = String(req.body?.description || "").trim().slice(0, 200);
    const rawSeed = String(req.body?.iconSeed || "sage").trim().toLowerCase();
    const initialChannel = slugifyChannelName(req.body?.initialChannel || "general") || "general";

    if (name.length < 2 || name.length > 50) {
      return res.status(400).json({ error: "Server name must be between 2 and 50 characters." });
    }

    const iconUrl = sanitizeImageDataUrl(req.body?.iconUrl);
    if (iconUrl === null) {
      return res.status(400).json({ error: "Server picture must be a valid image under 250KB." });
    }

    const iconSeed = VALID_SEEDS.has(rawSeed) ? rawSeed : "sage";
    const serverId = crypto.randomUUID();
    const channelId = crypto.randomUUID();
    const inviteCode = generateInviteCode();
    const me = req.user.id;

    const db = getDb();
    await db.batch(
      [
        {
          sql: `INSERT INTO servers (id, name, description, icon_url, icon_seed, invite_code, owner_id)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [serverId, name, description, iconUrl, iconSeed, inviteCode, me],
        },
        {
          sql: `INSERT INTO server_members (server_id, user_id, role)
                VALUES (?, ?, 'owner')`,
          args: [serverId, me],
        },
        {
          sql: `INSERT INTO channels (id, server_id, name, topic, type, position)
                VALUES (?, ?, ?, ?, 'text', 0)`,
          args: [channelId, serverId, initialChannel, `Welcome to #${initialChannel} in ${name}`],
        },
      ],
      "write"
    );

    return res.status(201).json({
      server: {
        id: serverId,
        name,
        description,
        iconUrl,
        iconSeed,
        inviteCode,
        ownerId: me,
        role: "owner",
        memberCount: 1,
        channels: [
          {
            id: channelId,
            serverId,
            name: initialChannel,
            topic: `Welcome to #${initialChannel} in ${name}`,
            type: "text",
            position: 0,
          },
        ],
      },
    });
  } catch (err) {
    console.error("[servers/create] error:", err);
    return res.status(500).json({ error: "Unable to create server right now." });
  }
});

// POST /api/servers/join — join a server by invite code
router.post("/servers/join", async (req, res) => {
  try {
    const inviteCode = String(req.body?.inviteCode || "").trim().toUpperCase();
    if (!inviteCode) {
      return res.status(400).json({ error: "Enter a server invite code." });
    }

    const db = getDb();
    const serverRes = await db.execute({
      sql: `SELECT id, name, description, icon_url, icon_seed, invite_code, owner_id
            FROM servers
            WHERE invite_code = ?
            LIMIT 1`,
      args: [inviteCode],
    });

    if (serverRes.rows.length === 0) {
      return res.status(404).json({ error: "Invalid invite code. Check the code and try again." });
    }

    const s = serverRes.rows[0];
    const serverId = String(s.id);
    const me = req.user.id;

    await db.execute({
      sql: `INSERT OR IGNORE INTO server_members (server_id, user_id, role) VALUES (?, ?, 'member')`,
      args: [serverId, me],
    });

    const memberIds = await getServerMemberIds(serverId);
    broadcastToUsers(memberIds, { type: "servers_updated", serverId });

    return res.json({ ok: true, serverId, name: String(s.name) });
  } catch (err) {
    console.error("[servers/join] error:", err);
    return res.status(500).json({ error: "Unable to join server." });
  }
});

// GET /api/servers/:serverId/members
router.get("/servers/:serverId/members", async (req, res) => {
  try {
    const serverId = String(req.params.serverId);
    const role = await getUserMembership(serverId, req.user.id);
    if (!role) {
      return res.status(403).json({ error: "You are not a member of this server." });
    }

    const db = getDb();
    const resMembers = await db.execute({
      sql: `SELECT u.id, u.username, u.display_name, u.avatar_seed, u.avatar_url, sm.role
            FROM server_members sm
            JOIN users u ON u.id = sm.user_id
            WHERE sm.server_id = ?
            ORDER BY CASE sm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.display_name ASC`,
      args: [serverId],
    });

    return res.json({
      members: resMembers.rows.map((r) => ({
        id: String(r.id),
        username: String(r.username),
        displayName: String(r.display_name),
        avatarSeed: String(r.avatar_seed || "sage"),
        avatarUrl: String(r.avatar_url || ""),
        role: String(r.role),
        online: isUserOnline(String(r.id)),
      })),
    });
  } catch (err) {
    console.error("[servers/members] error:", err);
    return res.status(500).json({ error: "Unable to load members." });
  }
});

// POST /api/servers/:serverId/channels — create a custom channel
router.post("/servers/:serverId/channels", async (req, res) => {
  try {
    const serverId = String(req.params.serverId);
    const role = await getUserMembership(serverId, req.user.id);
    if (!role) {
      return res.status(403).json({ error: "You are not a member of this server." });
    }

    const name = slugifyChannelName(req.body?.name);
    const topic = String(req.body?.topic || "").trim().slice(0, 140);
    const rawType = String(req.body?.type || "text").trim().toLowerCase();
    const type = VALID_CHANNEL_TYPES.has(rawType) ? rawType : "text";

    if (!name || name.length < 1) {
      return res.status(400).json({ error: "Enter a valid channel name (letters, numbers, or dashes)." });
    }

    const db = getDb();
    const posRes = await db.execute({
      sql: `SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM channels WHERE server_id = ?`,
      args: [serverId],
    });
    const position = Number(posRes.rows[0]?.next_pos || 0);
    const channelId = crypto.randomUUID();

    await db.execute({
      sql: `INSERT INTO channels (id, server_id, name, topic, type, position)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [channelId, serverId, name, topic, type, position],
    });

    const channel = { id: channelId, serverId, name, topic, type, position };
    const memberIds = await getServerMemberIds(serverId);
    broadcastToUsers(memberIds, { type: "channel_created", serverId, channel });

    return res.status(201).json({ channel });
  } catch (err) {
    console.error("[channels/create] error:", err);
    return res.status(500).json({ error: "Unable to create channel." });
  }
});

// DELETE /api/servers/:serverId/channels/:channelId
router.delete("/servers/:serverId/channels/:channelId", async (req, res) => {
  try {
    const serverId = String(req.params.serverId);
    const channelId = String(req.params.channelId);
    const role = await getUserMembership(serverId, req.user.id);

    if (role !== "owner" && role !== "admin") {
      return res.status(403).json({ error: "Only server owners or admins can delete channels." });
    }

    const db = getDb();
    const countRes = await db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM channels WHERE server_id = ?`,
      args: [serverId],
    });

    if (Number(countRes.rows[0]?.cnt || 0) <= 1) {
      return res.status(400).json({ error: "A server must have at least one channel." });
    }

    await db.execute({
      sql: `DELETE FROM channels WHERE id = ? AND server_id = ?`,
      args: [channelId, serverId],
    });

    const memberIds = await getServerMemberIds(serverId);
    broadcastToUsers(memberIds, { type: "channel_deleted", serverId, channelId });

    return res.json({ ok: true });
  } catch (err) {
    console.error("[channels/delete] error:", err);
    return res.status(500).json({ error: "Unable to delete channel." });
  }
});

// GET /api/channels/:channelId/messages
router.get("/channels/:channelId/messages", async (req, res) => {
  try {
    const db = getDb();
    const channelId = String(req.params.channelId);

    const chRes = await db.execute({
      sql: `SELECT id, server_id FROM channels WHERE id = ? LIMIT 1`,
      args: [channelId],
    });

    if (chRes.rows.length === 0) {
      return res.status(404).json({ error: "Channel not found." });
    }

    const serverId = String(chRes.rows[0].server_id);
    const role = await getUserMembership(serverId, req.user.id);
    if (!role) {
      return res.status(403).json({ error: "You do not have access to this channel." });
    }

    const msgRes = await db.execute({
      sql: `SELECT
              m.id,
              m.channel_id,
              m.author_id,
              m.content,
              m.created_at,
              u.username,
              u.display_name,
              u.avatar_seed,
              u.avatar_url
            FROM messages m
            JOIN users u ON u.id = m.author_id
            WHERE m.channel_id = ?
            ORDER BY m.created_at ASC
            LIMIT 100`,
      args: [channelId],
    });

    return res.json({
      messages: msgRes.rows.map((r) => ({
        id: String(r.id),
        channelId: String(r.channel_id),
        serverId,
        content: String(r.content),
        createdAt: String(r.created_at),
        author: {
          id: String(r.author_id),
          username: String(r.username),
          displayName: String(r.display_name),
          avatarSeed: String(r.avatar_seed || "sage"),
          avatarUrl: String(r.avatar_url || ""),
        },
      })),
    });
  } catch (err) {
    console.error("[channels/messages/get] error:", err);
    return res.status(500).json({ error: "Unable to load messages." });
  }
});

// POST /api/channels/:channelId/messages
router.post("/channels/:channelId/messages", async (req, res) => {
  try {
    const db = getDb();
    const channelId = String(req.params.channelId);
    const content = String(req.body?.content || "").trim();

    if (!content || content.length > 2000) {
      return res.status(400).json({ error: "Message must be between 1 and 2000 characters." });
    }

    const chRes = await db.execute({
      sql: `SELECT id, server_id FROM channels WHERE id = ? LIMIT 1`,
      args: [channelId],
    });

    if (chRes.rows.length === 0) {
      return res.status(404).json({ error: "Channel not found." });
    }

    const serverId = String(chRes.rows[0].server_id);
    const role = await getUserMembership(serverId, req.user.id);
    if (!role) {
      return res.status(403).json({ error: "You do not have access to this channel." });
    }

    const messageId = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    await db.execute({
      sql: `INSERT INTO messages (id, channel_id, author_id, content, created_at)
            VALUES (?, ?, ?, ?, ?)`,
      args: [messageId, channelId, req.user.id, content, createdAt],
    });

    const message = {
      id: messageId,
      channelId,
      serverId,
      content,
      createdAt,
      author: {
        id: req.user.id,
        username: req.user.username,
        displayName: req.user.displayName,
        avatarSeed: req.user.avatarSeed,
        avatarUrl: req.user.avatarUrl,
      },
    };

    const memberIds = await getServerMemberIds(serverId);
    broadcastToUsers(memberIds, { type: "channel_message", message });

    return res.status(201).json({ message });
  } catch (err) {
    console.error("[channels/messages/post] error:", err);
    return res.status(500).json({ error: "Unable to send message." });
  }
});

export default router;
