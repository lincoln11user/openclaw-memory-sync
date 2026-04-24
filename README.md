# OpenClaw Memory Sync

**Sync your OpenClaw memories across all your devices.**

If you use OpenClaw on a laptop, desktop, Android phone, VPS, etc., each instance has its own `memory/` directory. This project keeps them in sync — so what you learn on one device is available everywhere.

## How It Works

```
┌──────────────────┐     ┌────────────────────────┐     ┌──────────────────┐
│  OpenClaw (A)    │     │    Sync Server API     │     │  OpenClaw (B)    │
│  Laptop          │◀───▶│  (Railway / Fly.io /   │◀───▶│  Desktop         │
│  memory/         │     │   Raspberry Pi)        │     │  memory/         │
└──────────────────┘     └────────────────────────┘     └──────────────────┘
         │                                                   │
         └──────────── same memory/ files ──────────────────┘
```

- **Sync Agent** runs on each device (cron every 30 min, or file-watcher mode)
- **Sync Server** stores the canonical memory state and resolves merges
- **MEMORY.md** uses 3-way merge; daily notes are unique per day (never conflict)

## Quick Start

### 1. Deploy the server

```bash
git clone https://github.com/YOUR_USER/openclaw-memory-sync.git
cd openclaw-memory-sync/server
cp .env.example .env
# Edit .env: set SYNC_SECRET (strong random string)
npm install
npm start
```

Deploy to Railway, Fly.io, or any Node host:
```bash
# Railway
railway init
railway up

# Fly.io
fly launch
fly deploy
```

### 2. Set up each device

```bash
cd openclaw-memory-sync/agent
cp .env.example .env
# Edit .env: set SERVER_URL and SYNC_SECRET
npm install
```

**Manual sync:**
```bash
npm run sync
```

**Watch mode** (sync immediately on any file change):
```bash
npm run watch
```

**Cron** (every 30 min automatically):
```bash
# macOS/Linux
crontab -e
# */30 * * * * cd /path/to/agent && npm run sync >> /path/to/sync.log 2>&1

# Windows Task Scheduler
# Create a task running: powershell -Command "cd C:\path\to\agent; npm run sync"
```

## What Gets Synced

| File | Strategy |
|------|----------|
| `memory/YYYY-MM-DD.md` | Full sync — one file per day, no conflicts |
| `MEMORY.md` | 3-way merge — if same line edited on two devices, both versions preserved with markers |
| `HEARTBEAT.md` | Last-write-wins |
| Any other `memory/*.md` | Last-write-wins |

## Security

- All agents authenticate with a shared `SYNC_SECRET` via `Authorization: Bearer <secret>`
- No data stored on third-party servers — you control the server
- `MEMORY.md` conflicts are marked with `<<<<<<` / `======` / `>>>>>>` so you can review them

## Architecture

- **`server/`** — Node.js + Express API. Stores memories as flat files on disk (or in a Git repo if you want versioned history). Production-ready for several dozen devices.
- **`agent/`** — Per-device companion. Uses file walks to discover changed memories, pushes to server, pulls remote changes. No Git required on the device.

## Limitations

- **Eventual consistency only** — not real-time. Set your cron to ~15-30 min for near-real-time.
- **MEMORY.md conflicts** need human review when two devices edit the same line.
- Works best when devices sync frequently.

## Contributing

PRs welcome! The spec is in `SPEC.md`. Open an issue to discuss big changes first.
