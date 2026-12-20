# Uranium

A modern, Material You (Material Design 3) web messaging platform built for communities, friends, and teams — powered by Node.js, Express, and [Turso](https://turso.tech/).

## Features (v0.1)

- **Material Design 3 & M3 Expressive UI**: Full Light Mode and Dark Mode tonal surface hierarchy, pill buttons with state layers & press-morph animations, and 5 live Material You dynamic color seeds.
- **Homepage (`/`)**: Product introduction, live interactive chat preview, feature showcase, and theme switcher.
- **Turso-Backed Authentication (`/login`)**: Account signup, login, salted `scrypt` password hashing, and HTTP-only session cookies persisted in Turso.
- **Auto-Initialized Schema**: On startup, the server automatically creates the `users` and `sessions` tables in Turso.
- **Workspace Shell (`/app`)**: Protected M3 navigation-rail workspace ready for real-time channels and messaging.

## Deploying on Render

1. Create a new **Web Service** on Render connected to this repository.
2. Set the following settings:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
3. Add these **Environment Variables** in Render:
   - `TURSO_DATABASE_URL` — your `libsql://...` database URL
   - `TURSO_AUTH_TOKEN` — your Turso read-write auth token
   - `NODE_ENV` — `production`
4. Deploy and visit `/api/health` to confirm your Turso connection is live.

## Local Development

```bash
cp .env.example .env
# Fill in TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in .env
npm install
npm run dev
```
