import "dotenv/config";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cookieParser from "cookie-parser";
import { initDatabase, checkDatabaseHealth } from "./db.js";
import authRouter from "./auth.js";
import friendsRouter from "./friends.js";
import serversRouter from "./servers.js";
import { initRealtime } from "./realtime.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "..", "public");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const MAIN_DOMAIN = String(process.env.MAIN_DOMAIN || "").trim().toLowerCase();

app.set("trust proxy", 1);
app.use(express.json({ limit: "3mb" }));
app.use(cookieParser());

// API routes
app.use("/api/auth", authRouter);
app.use("/api", serversRouter);
app.use("/api", friendsRouter);

app.get("/api/health", async (_req, res) => {
  try {
    const dbStatus = await checkDatabaseHealth();
    res.json({
      status: "ok",
      app: "Uranium",
      database: dbStatus,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({
      status: "error",
      app: "Uranium",
      error: err.message || "Database connection failed",
    });
  }
});

// Static assets first so invite subdomains can load CSS/JS cleanly
app.use(express.static(publicDir, { index: false }));

// Subdomain invite router: e.g. my-server.yourdomain.com -> invite page
app.get("/", (req, res) => {
  const host = String(req.hostname || "").toLowerCase();
  let inviteSubdomain = null;

  if (MAIN_DOMAIN && host.endsWith(`.${MAIN_DOMAIN}`)) {
    const prefix = host.slice(0, -(MAIN_DOMAIN.length + 1));
    if (prefix && !prefix.includes(".") && prefix !== "www") {
      inviteSubdomain = prefix;
    }
  } else if (
    !host.endsWith(".onrender.com") &&
    !host.endsWith(".workers.dev") &&
    host !== "localhost" &&
    !/^\d+\.\d+\.\d+\.\d+$/.test(host)
  ) {
    const parts = host.split(".");
    if (parts.length >= 3 && parts[0] !== "www") {
      inviteSubdomain = parts[0];
    }
  }

  if (inviteSubdomain) {
    return res.sendFile(path.join(publicDir, "invite.html"));
  }
  return res.sendFile(path.join(publicDir, "index.html"));
});

// Path-based invite routes (works immediately on Render & custom domains)
app.get(["/invite/:slug", "/i/:slug"], (_req, res) => {
  res.sendFile(path.join(publicDir, "invite.html"));
});

// Clean page routes
app.get("/login", (_req, res) => {
  res.sendFile(path.join(publicDir, "login.html"));
});

app.get(["/account-create", "/account%20create", "/account_create", "/signup"], (_req, res) => {
  res.sendFile(path.join(publicDir, "account-create.html"));
});

app.get(["/forgot-password", "/wip"], (_req, res) => {
  res.sendFile(path.join(publicDir, "wip.html"));
});

app.get("/app", (_req, res) => {
  res.sendFile(path.join(publicDir, "app.html"));
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

async function start() {
  try {
    await initDatabase();
    console.log("[uranium] Turso database initialized.");
  } catch (err) {
    console.error("[uranium] Warning: Database failed to initialize on boot:", err.message);
  }

  const server = http.createServer(app);
  initRealtime(server);

  server.listen(PORT, () => {
    console.log(`[uranium] Server running on http://localhost:${PORT}`);
  });
}

start();
