import { WebSocketServer, WebSocket } from "ws";
import { SESSION_COOKIE_NAME, getUserFromToken } from "./auth.js";

const userSockets = new Map();

function parseCookieHeader(header = "") {
  const out = {};
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function initRealtime(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  wss.on("connection", async (ws, req) => {
    try {
      const cookies = parseCookieHeader(req.headers.cookie || "");
      const token = cookies[SESSION_COOKIE_NAME];
      const user = await getUserFromToken(token);

      if (!user) {
        ws.close(4001, "Unauthorized");
        return;
      }

      ws.userId = user.id;
      ws.isAlive = true;

      if (!userSockets.has(user.id)) {
        userSockets.set(user.id, new Set());
      }
      userSockets.get(user.id).add(ws);

      ws.on("pong", () => {
        ws.isAlive = true;
      });

      ws.on("close", () => {
        const set = userSockets.get(user.id);
        if (set) {
          set.delete(ws);
          if (set.size === 0) userSockets.delete(user.id);
        }
      });

      ws.send(JSON.stringify({ type: "connected", userId: user.id }));
    } catch (err) {
      console.error("[realtime] connection error:", err);
      ws.close(1011, "Server error");
    }
  });

  // Keep connections alive across Render proxies
  const interval = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);

  wss.on("close", () => clearInterval(interval));
  return wss;
}

export function sendToUser(userId, payload) {
  const sockets = userSockets.get(String(userId));
  if (!sockets || sockets.size === 0) return;
  const serialized = JSON.stringify(payload);
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(serialized);
    }
  }
}

export function broadcastToUsers(userIds, payload) {
  const serialized = JSON.stringify(payload);
  const seen = new Set();
  for (const rawId of userIds) {
    const id = String(rawId);
    if (seen.has(id)) continue;
    seen.add(id);
    const sockets = userSockets.get(id);
    if (!sockets) continue;
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(serialized);
      }
    }
  }
}

export function isUserOnline(userId) {
  const sockets = userSockets.get(String(userId));
  return Boolean(sockets && sockets.size > 0);
}
