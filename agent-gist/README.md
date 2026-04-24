# OpenClaw Memory Sync — via GitHub Gist

**No server required** — uses GitHub Gists as a free, zero-infrastructure shared store.

---

## Setup

### 1. Get a GitHub token with `gist` scope

Generate at: https://github.com/settings/tokens → **Generate new token (classic)**
→勾选 **`gist`** →复制 token

### 2. Clone & install

```bash
git clone https://github.com/lincoln11user/openclaw-memory-sync.git
cd openclaw-memory-sync/agent-gist
npm install
```

### 3. Configure

```bash
cp .env.example .env
# Edit .env:
# GH_TOKEN=your_github_token_with_gist_scope
# DEVICE_GIST_ID=leave_empty_on_first_run
# SHARED_GIST_ID=688416c62dc9138868cf4a95c60da250
# MEMORY_DIR=path/to/openclaw/memory
```

### 4. Run

```bash
npm run sync      # manual one-shot sync
npm run watch     # watch mode — sync on every file change
```

---

## How It Works

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  OpenClaw (Mac) │     │   GitHub Gists    │     │ OpenClaw (PC)   │
│  DEVICE_GIST    │◀───▶│  SHARED_GIST     │◀───▶│  DEVICE_GIST    │
│  d7a2170b...    │     │  688416c62...    │     │  (auto-created) │
└─────────────────┘     └──────────────────┘     └─────────────────┘
         │                                           │
    memory/*.md                               memory/*.md
```

- **Each device** pushes/pulls from its own Gist (DEVICE_GIST_ID)
- **Shared memory** (MEMORY.md) lives in the shared Gist — 3-way merge on write
- **Daily notes** (`memory/YYYY-MM-DD.md`) sync via device Gists — no conflicts (unique per day)

## First Run

On first run without a `DEVICE_GIST_ID`, the agent creates a new Gist automatically and prints its ID. Add that ID to your `.env` on other devices so they know where to push this device's memory.

```bash
npm run sync
# → "Created device Gist: https://gist.github.com/lincoln11user/xxxxxxxx"
# → Copy the xxxxxxxx into DEVICE_GIST_ID on other devices
```

## Scheduling

```bash
# macOS / Linux — sync every 30 min
*/30 * * * * cd ~/openclaw-memory-sync/agent-gist && npm run sync >> sync.log 2>&1

# Windows Task Scheduler
# Create task: powershell -Command "cd C:\path\to\agent-gist; npm run sync"
```

## File Sync Strategy

| File | Where | Strategy |
|------|-------|----------|
| `MEMORY.md` | Shared Gist | 3-way line merge |
| `memory/YYYY-MM-DD.md` | Device Gist | Full sync, no conflicts |
| `HEARTBEAT.md` | Device Gist | Last-write-wins |
| Any `memory/*.md` | Device Gist | Last-write-wins |
