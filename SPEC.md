# OpenClaw Memory Sync — Design Spec

## What It Does

OpenClaw instances (on different devices) maintain local memories as Markdown files (`memory/YYYY-MM-DD.md`, `MEMORY.md`, etc.). This project lets every instance push/pull memories to a central Git repository, so knowledge accumulated on any device is available everywhere — without conflicts.

## Architecture

```
┌──────────────┐     ┌─────────────────────┐     ┌──────────────┐
│  OpenClaw A  │────▶│   Sync Server + Git  │◀────│  OpenClaw B  │
│  (laptop)    │     │   (e.g. Railway,    │     │  (desktop)   │
└──────────────┘     │   Fly.io, or even    │     └──────────────┘
                     │   a Raspberry Pi)   │
┌──────────────┐     └─────────────────────┘     ┌──────────────┐
│  OpenClaw C  │◀────────────────────────────────│  OpenClaw D  │
│  (Android)   │                                 │  (VPS)       │
└──────────────┘                                 └──────────────┘
```

**Sync Server** — a small Node.js web service that:
- Accepts memory pushes from agents (POST /memory/push)
- Serves the latest memory state for pulls (GET /memory/pull)
- Resolves simple 3-way merge conflicts automatically
- Stores memories in a bare Git repo on the server side

**Sync Agent** — a lightweight per-device companion that:
- Runs as a cron job (every ~30 min) or can be triggered manually
- Compares local `memory/` directory with the server's state
- Pushes new/updated files, pulls remote changes
- Uses `git pull --rebase` under the hood (each instance clones the repo)

## Memory File Conventions

| File | Purpose | Sync Strategy |
|------|---------|---------------|
| `memory/YYYY-MM-DD.md` | Daily raw logs | Full file sync, never conflicts (unique by date) |
| `MEMORY.md` | Long-term curated memory | 3-way merge (text lines) |
| `HEARTBEAT.md` | Heartbeat checklist | Full file sync (overwrite) |
| `MEMORY.md` + `memory/*.md` | All other memory files | Full file sync |

## API Endpoints

### `GET /health`
Returns `{ ok: true, lastSync: timestamp }`

### `GET /memory/pull?since=unix_timestamp`
Returns JSON: `{ files: [{path, content, updatedAt}], timestamp }`

### `POST /memory/push`
Body JSON: `{ files: [{path, content}], deviceId, timestamp }`
Returns: `{ ok: true, merged: boolean, conflicts: [{path}] }`

### `GET /memory/state`
Returns git-style status: which files changed locally on each device.

## Conflict Resolution

1. **Same day daily notes** → Never conflict (unique filename per day)
2. **MEMORY.md** → 3-way merge at line level; if same line edited on two devices → mark as conflict for human review (written to `MEMORY.md.conflicts` with both versions)
3. **Everything else** → Last-write-wins (most recent `updatedAt` wins)

## Security

- Each device has a unique `deviceId` and a shared `syncSecret` (set via env var on the server)
- Agents authenticate with `Authorization: Bearer <syncSecret>`
- Server can optionally whitelist specific device IDs

## Deployment

### Server (Railway/Fly.io/Docker)
```bash
cd server
cp .env.example .env  # set SYNC_SECRET and PORT
npm install
npm start
```

### Agent (per device)
```bash
cd agent
cp .env.example .env  # set SERVER_URL and SYNC_SECRET
# Point it at your OpenClaw workspace memory/ directory
npm run sync
```

## Why Not Just Use Git Directly?

You could — but this abstracts away Git complexity for non-technical users, adds merge logic for human-readable Markdown, provides a simple API, and gives a central hub even if some devices can't SSH out.

## Limitations

- No real-time sync — this is eventual consistency, not distributed consensus
- Conflicts in `MEMORY.md` across multiple devices need human review
- Works best when each device syncs frequently (say, every 30 min)
