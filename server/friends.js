import crypto from "node:crypto";
import express from "express";
import { getDb } from "./db.js";
import { requireAuth } from "./auth.js";
import { sendToUser, isUserOnline } from "./realtime.js";

const router = express.Router();
router.use(requireAuth);

function mapUserSummary(row, prefix = "") {
  return {
    id: String(row[`${prefix}id`]),
    username: String(row[`${prefix}username`]),
    displayName: String(row[`${prefix}display_name`]),
    avatarSeed: String(row[`${prefix}avatar_seed`] || "sage"),
    avatarUrl: String(row[`${prefix}avatar_url`] || ""),
    bio: String(row[`${prefix}bio`] || ""),
    online: isUserOnline(String(row[`${prefix}id`])),
  };
}

// GET /api/friends — list accepted friends, incoming requests, and outgoing requests
router.get("/friends", async (req, res) => {
  try {
    const db = getDb();
    const me = req.user.id;

    const result = await db.execute({
      sql: `SELECT
              f.id AS friendship_id,
              f.requester_id,
              f.addressee_id,
              f.status,
              f.created_at,
              u.id AS u_id,
              u.username AS u_username,
              u.display_name AS u_display_name,
              u.avatar_seed AS u_avatar_seed,
              u.avatar_url AS u_avatar_url,
              u.bio AS u_bio
            FROM friendships f
            JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
            WHERE f.requester_id = ? OR f.addressee_id = ?
            ORDER BY f.updated_at DESC`,
      args: [me, me, me],
    });

    const friends = [];
    const incoming = [];
    const outgoing = [];

    for (const row of result.rows) {
      const entry = {
        friendshipId: String(row.friendship_id),
        createdAt: String(row.created_at),
        user: mapUserSummary(row, "u_"),
      };
      if (row.status === "accepted") {
        friends.push(entry);
      } else if (String(row.addressee_id) === me) {
        incoming.push(entry);
      } else {
        outgoing.push(entry);
      }
    }

    return res.json({ friends, incoming, outgoing });
  } catch (err) {
    console.error("[friends/list] error:", err);
    return res.status(500).json({ error: "Unable to load friends." });
  }
});

// POST /api/friends/request — send a friend request by username
router.post("/friends/request", async (req, res) => {
  try {
    const rawUsername = String(req.body?.username || "").trim().replace(/^@+/, "");
    if (!rawUsername) {
      return res.status(400).json({ error: "Enter a username to add." });
    }

    const db = getDb();
    const targetRes = await db.execute({
      sql: `SELECT id, username, display_name, avatar_seed, avatar_url, bio
            FROM users
            WHERE username = ?
            LIMIT 1`,
      args: [rawUsername],
    });

    if (targetRes.rows.length === 0) {
      return res.status(404).json({ error: `No user found with username @${rawUsername}.` });
    }

    const target = targetRes.rows[0];
    const targetId = String(target.id);
    const me = req.user.id;

    if (targetId === me) {
      return res.status(400).json({ error: "You cannot send a friend request to yourself." });
    }

    const existingRes = await db.execute({
      sql: `SELECT id, requester_id, addressee_id, status
            FROM friendships
            WHERE (requester_id = ? AND addressee_id = ?)
               OR (requester_id = ? AND addressee_id = ?)
            LIMIT 1`,
      args: [me, targetId, targetId, me],
    });

    if (existingRes.rows.length > 0) {
      const existing = existingRes.rows[0];
      if (existing.status === "accepted") {
        return res.status(409).json({ error: `You are already friends with @${target.username}.` });
      }
      if (String(existing.requester_id) === me) {
        return res.status(409).json({ error: `Friend request to @${target.username} is already pending.` });
      }
      // They already sent us a request — accept it automatically!
      await db.execute({
        sql: `UPDATE friendships SET status = 'accepted', updated_at = datetime('now') WHERE id = ?`,
        args: [String(existing.id)],
      });
      const notifId = crypto.randomUUID();
      await db.execute({
        sql: `INSERT INTO notifications (id, user_id, type, actor_id, reference_id, title, body)
              VALUES (?, ?, 'friend_accepted', ?, ?, ?, ?)`,
        args: [
          notifId,
          targetId,
          me,
          String(existing.id),
          "Friend request accepted",
          `${req.user.displayName} (@${req.user.username}) accepted your friend request.`,
        ],
      });
      sendToUser(targetId, { type: "friends_updated" });
      sendToUser(targetId, { type: "notifications_updated" });
      return res.json({
        status: "accepted",
        message: `You and @${target.username} are now friends!`,
      });
    }

    const friendshipId = crypto.randomUUID();
    const notifId = crypto.randomUUID();

    await db.batch(
      [
        {
          sql: `INSERT INTO friendships (id, requester_id, addressee_id, status)
                VALUES (?, ?, ?, 'pending')`,
          args: [friendshipId, me, targetId],
        },
        {
          sql: `INSERT INTO notifications (id, user_id, type, actor_id, reference_id, title, body)
                VALUES (?, ?, 'friend_request', ?, ?, ?, ?)`,
          args: [
            notifId,
            targetId,
            me,
            friendshipId,
            "New friend request",
            `${req.user.displayName} (@${req.user.username}) wants to be your friend.`,
          ],
        },
      ],
      "write"
    );

    sendToUser(targetId, { type: "friends_updated" });
    sendToUser(targetId, { type: "notifications_updated" });

    return res.status(201).json({
      status: "pending",
      friendshipId,
      message: `Friend request sent to @${target.username}.`,
    });
  } catch (err) {
    console.error("[friends/request] error:", err);
    return res.status(500).json({ error: "Unable to send friend request." });
  }
});

// POST /api/friends/:friendshipId/accept
router.post("/friends/:friendshipId/accept", async (req, res) => {
  try {
    const db = getDb();
    const me = req.user.id;
    const friendshipId = String(req.params.friendshipId);

    const existing = await db.execute({
      sql: `SELECT id, requester_id, addressee_id, status FROM friendships WHERE id = ? LIMIT 1`,
      args: [friendshipId],
    });

    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Friend request not found." });
    }

    const row = existing.rows[0];
    if (String(row.addressee_id) !== me) {
      return res.status(403).json({ error: "Only the recipient can accept this friend request." });
    }

    if (row.status === "accepted") {
      return res.json({ ok: true, status: "accepted" });
    }

    const requesterId = String(row.requester_id);
    const notifId = crypto.randomUUID();

    await db.batch(
      [
        {
          sql: `UPDATE friendships SET status = 'accepted', updated_at = datetime('now') WHERE id = ?`,
          args: [friendshipId],
        },
        {
          sql: `UPDATE notifications SET read = 1 WHERE user_id = ? AND reference_id = ?`,
          args: [me, friendshipId],
        },
        {
          sql: `INSERT INTO notifications (id, user_id, type, actor_id, reference_id, title, body)
                VALUES (?, ?, 'friend_accepted', ?, ?, ?, ?)`,
          args: [
            notifId,
            requesterId,
            me,
            friendshipId,
            "Friend request accepted",
            `${req.user.displayName} (@${req.user.username}) accepted your friend request.`,
          ],
        },
      ],
      "write"
    );

    sendToUser(requesterId, { type: "friends_updated" });
    sendToUser(requesterId, { type: "notifications_updated" });
    sendToUser(me, { type: "friends_updated" });
    sendToUser(me, { type: "notifications_updated" });

    return res.json({ ok: true, status: "accepted" });
  } catch (err) {
    console.error("[friends/accept] error:", err);
    return res.status(500).json({ error: "Unable to accept friend request." });
  }
});

// POST /api/friends/:friendshipId/decline
router.post("/friends/:friendshipId/decline", async (req, res) => {
  try {
    const db = getDb();
    const me = req.user.id;
    const friendshipId = String(req.params.friendshipId);

    const existing = await db.execute({
      sql: `SELECT id, requester_id, addressee_id FROM friendships WHERE id = ? LIMIT 1`,
      args: [friendshipId],
    });

    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Friend request not found." });
    }

    const row = existing.rows[0];
    const requesterId = String(row.requester_id);
    const addresseeId = String(row.addressee_id);

    if (requesterId !== me && addresseeId !== me) {
      return res.status(403).json({ error: "Not authorized to modify this request." });
    }

    await db.batch(
      [
        { sql: `DELETE FROM friendships WHERE id = ?`, args: [friendshipId] },
        { sql: `DELETE FROM notifications WHERE reference_id = ? AND type = 'friend_request'`, args: [friendshipId] },
      ],
      "write"
    );

    sendToUser(requesterId, { type: "friends_updated" });
    sendToUser(addresseeId, { type: "friends_updated" });
    sendToUser(addresseeId, { type: "notifications_updated" });

    return res.json({ ok: true });
  } catch (err) {
    console.error("[friends/decline] error:", err);
    return res.status(500).json({ error: "Unable to decline friend request." });
  }
});

// GET /api/friends/dm/:friendUserId
router.get("/friends/dm/:friendUserId", async (req, res) => {
  try {
    const db = getDb();
    const me = req.user.id;
    const friendId = String(req.params.friendUserId);

    const check = await db.execute({
      sql: `SELECT id FROM friendships
            WHERE status = 'accepted'
              AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))
            LIMIT 1`,
      args: [me, friendId, friendId, me],
    });

    if (check.rows.length === 0) {
      return res.status(403).json({ error: "You can only message accepted friends." });
    }

    const msgs = await db.execute({
      sql: `SELECT
              m.id,
              m.sender_id,
              m.recipient_id,
              m.content,
              m.created_at,
              u.username,
              u.display_name,
              u.avatar_seed,
              u.avatar_url
            FROM direct_messages m
            JOIN users u ON u.id = m.sender_id
            WHERE (m.sender_id = ? AND m.recipient_id = ?)
               OR (m.sender_id = ? AND m.recipient_id = ?)
            ORDER BY m.created_at ASC
            LIMIT 100`,
      args: [me, friendId, friendId, me],
    });

    return res.json({
      messages: msgs.rows.map((r) => ({
        id: String(r.id),
        senderId: String(r.sender_id),
        recipientId: String(r.recipient_id),
        content: String(r.content),
        createdAt: String(r.created_at),
        author: {
          id: String(r.sender_id),
          username: String(r.username),
          displayName: String(r.display_name),
          avatarSeed: String(r.avatar_seed || "sage"),
          avatarUrl: String(r.avatar_url || ""),
        },
      })),
    });
  } catch (err) {
    console.error("[friends/dm/get] error:", err);
    return res.status(500).json({ error: "Unable to load messages." });
  }
});

// POST /api/friends/dm/:friendUserId
router.post("/friends/dm/:friendUserId", async (req, res) => {
  try {
    const db = getDb();
    const me = req.user.id;
    const friendId = String(req.params.friendUserId);
    const content = String(req.body?.content || "").trim();

    if (!content || content.length > 2000) {
      return res.status(400).json({ error: "Message must be between 1 and 2000 characters." });
    }

    const check = await db.execute({
      sql: `SELECT id FROM friendships
            WHERE status = 'accepted'
              AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))
            LIMIT 1`,
      args: [me, friendId, friendId, me],
    });

    if (check.rows.length === 0) {
      return res.status(403).json({ error: "You can only message accepted friends." });
    }

    const messageId = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    await db.execute({
      sql: `INSERT INTO direct_messages (id, sender_id, recipient_id, content, created_at)
            VALUES (?, ?, ?, ?, ?)`,
      args: [messageId, me, friendId, content, createdAt],
    });

    const payload = {
      id: messageId,
      senderId: me,
      recipientId: friendId,
      content,
      createdAt,
      author: {
        id: me,
        username: req.user.username,
        displayName: req.user.displayName,
        avatarSeed: req.user.avatarSeed,
        avatarUrl: req.user.avatarUrl,
      },
    };

    sendToUser(friendId, { type: "dm_message", message: payload });
    sendToUser(me, { type: "dm_message", message: payload });

    return res.status(201).json({ message: payload });
  } catch (err) {
    console.error("[friends/dm/post] error:", err);
    return res.status(500).json({ error: "Unable to send direct message." });
  }
});

// GET /api/notifications
router.get("/notifications", async (req, res) => {
  try {
    const db = getDb();
    const me = req.user.id;

    const result = await db.execute({
      sql: `SELECT
              n.id,
              n.type,
              n.actor_id,
              n.reference_id,
              n.title,
              n.body,
              n.read,
              n.created_at,
              f.status AS friendship_status,
              u.username AS actor_username,
              u.display_name AS actor_display_name,
              u.avatar_seed AS actor_avatar_seed,
              u.avatar_url AS actor_avatar_url
            FROM notifications n
            LEFT JOIN friendships f ON f.id = n.reference_id AND n.type = 'friend_request'
            LEFT JOIN users u ON u.id = n.actor_id
            WHERE n.user_id = ?
            ORDER BY n.created_at DESC
            LIMIT 40`,
      args: [me],
    });

    const notifications = result.rows.map((r) => ({
      id: String(r.id),
      type: String(r.type),
      referenceId: r.reference_id ? String(r.reference_id) : null,
      friendshipStatus: r.friendship_status ? String(r.friendship_status) : null,
      title: String(r.title),
      body: String(r.body),
      read: Number(r.read) === 1,
      createdAt: String(r.created_at),
      actor: r.actor_id
        ? {
            id: String(r.actor_id),
            username: String(r.actor_username || ""),
            displayName: String(r.actor_display_name || ""),
            avatarSeed: String(r.actor_avatar_seed || "sage"),
            avatarUrl: String(r.actor_avatar_url || ""),
          }
        : null,
    }));

    const unreadCount = notifications.filter(
      (n) => !n.read || (n.type === "friend_request" && n.friendshipStatus === "pending")
    ).length;

    return res.json({ notifications, unreadCount });
  } catch (err) {
    console.error("[notifications/get] error:", err);
    return res.status(500).json({ error: "Unable to load notifications." });
  }
});

// POST /api/notifications/read
router.post("/notifications/read", async (req, res) => {
  try {
    const db = getDb();
    await db.execute({
      sql: `UPDATE notifications SET read = 1 WHERE user_id = ?`,
      args: [req.user.id],
    });
    return res.json({ ok: true });
  } catch (err) {
    console.error("[notifications/read] error:", err);
    return res.status(500).json({ error: "Unable to mark notifications read." });
  }
});

export default router;
