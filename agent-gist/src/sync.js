require('dotenv').config();
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { machineIdSync } = require('./machine-id');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.plain()),
  transports: [new winston.transports.Console()]
});

const GIST_TOKEN = process.env.GIST_TOKEN || process.env.GH_TOKEN;
const DEVICE_GIST_ID = process.env.DEVICE_GIST_ID;   // each device writes to its own Gist
const SHARED_GIST_ID = process.env.SHARED_GIST_ID;  // shared memory Gist (MEMORY.md)
const MEMORY_DIR = process.env.MEMORY_DIR || path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw/memory');
const DEVICE_ID_FILE = path.join(MEMORY_DIR, '.device-id');

const api = axios.create({
  baseURL: 'https://api.github.com',
  headers: {
    Authorization: `Bearer ${GIST_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'OpenClaw-MemorySync/1.0'
  },
  timeout: 15000
});

// ─── Device ID ────────────────────────────────────────────────────────────────

function getDeviceId() {
  if (fs.existsSync(DEVICE_ID_FILE)) {
    return fs.readFileSync(DEVICE_ID_FILE, 'utf8').trim();
  }
  const id = machineIdSync() || `device-${Date.now()}`;
  fs.mkdirSync(MEMORY_DIR, { recursive: true });
  fs.writeFileSync(DEVICE_ID_FILE, id);
  return id;
}

// ─── Gist helpers ──────────────────────────────────────────────────────────────

// Fetch a Gist by ID
async function fetchGist(gistId) {
  try {
    const r = await api.get(`/gists/${gistId}`);
    return r.data;
  } catch (e) {
    if (e.response?.status === 404) return null;
    throw e;
  }
}

// Update or create a Gist (first push creates it, subsequent pushes update)
async function pushGist(gistId, description, files, deviceId) {
  const fileEntries = {};
  for (const { path: p, content } of files) {
    fileEntries[p] = { content };
  }

  if (gistId) {
    // Update existing Gist
    const r = await api.patch(`/gists/${gistId}`, {
      description,
      files: fileEntries
    });
    return r.data;
  } else {
    // Create new Gist
    const r = await api.post('/gists', {
      description,
      public: false,
      files: fileEntries
    });
    return r.data;
  }
}

// ─── File discovery ─────────────────────────────────────────────────────────────

function walkMemoryDir(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir)) {
    if (entry === '.device-id') continue;
    const full = path.join(dir, entry);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      files.push(...walkMemoryDir(full));
    } else {
      files.push({
        path: path.relative(MEMORY_DIR, full).replace(/\\/g, '/'),
        content: fs.readFileSync(full, 'utf8'),
        updatedAt: stat.mtimeMs
      });
    }
  }
  return files;
}

// ─── Merge logic ──────────────────────────────────────────────────────────────

// Line-by-line 3-way merge for MEMORY.md
function threeWayMerge(local, remote, base) {
  const localLines = local.split('\n');
  const remoteLines = remote.split('\n');
  const baseLines = base.split('\n');
  const result = [];
  const maxLen = Math.max(localLines.length, remoteLines.length, baseLines.length);

  for (let i = 0; i < maxLen; i++) {
    const l = localLines[i] ?? null;
    const r = remoteLines[i] ?? null;
    const b = baseLines[i] ?? null;

    if (l === r) {
      result.push(l);
    } else if (l === b) {
      result.push(r); // remote only changed
    } else if (r === b) {
      result.push(l); // local only changed
    } else {
      // Both changed differently — keep both with markers
      result.push(`<<<<<< LOCAL`);
      result.push(l);
      result.push(`======`);
      result.push(r);
      result.push(`>>>>>> REMOTE`);
    }
  }
  return result.join('\n');
}

// ─── Core sync ────────────────────────────────────────────────────────────────

async function sync() {
  const deviceId = getDeviceId();
  logger.info(`[${deviceId}] Starting Gist sync`);

  if (!GIST_TOKEN) {
    logger.error('GIST_TOKEN not set — cannot sync');
    process.exit(1);
  }

  try {
    const localFiles = walkMemoryDir(MEMORY_DIR);
    logger.info(`[${deviceId}] Local files: ${localFiles.length}`);

    // ── STEP 1: Read device's own Gist (if exists) ──
    const ownGist = DEVICE_GIST_ID ? await fetchGist(DEVICE_GIST_ID) : null;

    // ── STEP 2: Build file map from local ──
    const localByPath = new Map(localFiles.map(f => [f.path, f]));

    // ── STEP 3: Pull remote changes from own Gist (other devices may have updated it) ──
    if (ownGist) {
      for (const [fname, fdata] of Object.entries(ownGist.files)) {
        const localFile = localByPath.get(fname);
        if (!localFile) {
          // Remote has file local doesn't — pull it
          const safe = fname.replace(/\.\./g, '');
          const fullPath = path.join(MEMORY_DIR, safe);
          fs.mkdirSync(path.dirname(fullPath), { recursive: true });
          fs.writeFileSync(fullPath, fdata.content);
          logger.info(`[${deviceId}] Pulled new: ${fname}`);
        } else if (fdata.truncated !== false && ownGist.updated_at) {
          // Check if remote is newer (simple: compare updated_at timestamps)
          const remoteDate = new Date(ownGist.updated_at).getTime();
          // For individual file updates we'd need per-file timestamps — use gist-wide updated_at as proxy
          // This means a device push invalidates all local copies — acceptable for now
        }
      }
    }

    // ── STEP 4: Merge shared memory (SHARED_GIST_ID) ──
    if (SHARED_GIST_ID) {
      const sharedGist = await fetchGist(SHARED_GIST_ID);
      if (sharedGist) {
        for (const [fname, fdata] of Object.entries(sharedGist.files)) {
          if (fname === 'MEMORY.md') {
            const localPath = path.join(MEMORY_DIR, 'MEMORY.md');
            const localContent = fs.existsSync(localPath) ? fs.readFileSync(localPath, 'utf8') : '';
            // Use empty string as base — just detect conflicting edits
            const merged = threeWayMerge(localContent, fdata.content, '');
            const safe = fname.replace(/\.\./g, '');
            fs.writeFileSync(path.join(MEMORY_DIR, safe), merged);
            logger.info(`[${deviceId}] Merged shared: ${fname}`);
          }
        }
      }
    }

    // ── STEP 5: Push local changes to own Gist ──
    const toPush = localFiles.filter(f => {
      if (!ownGist) return true;
      const remoteFile = ownGist.files[f.path];
      if (!remoteFile) return true;
      // Push if local is newer — we track mtime
      return f.updatedAt > new Date(ownGist.updated_at).getTime();
    });

    if (toPush.length > 0 || !ownGist) {
      const gistId = ownGist?.id;
      const desc = `OpenClaw memory sync — device: ${deviceId}`;
      const updated = await pushGist(gistId, desc, toPush, deviceId);
      logger.info(`[${deviceId}] Pushed ${toPush.length} files to Gist ${updated.html_url}`);
    } else {
      logger.info(`[${deviceId}] Nothing to push`);
    }

    // ── STEP 6: Push shared memory to shared Gist ──
    const memoryPath = path.join(MEMORY_DIR, 'MEMORY.md');
    if (fs.existsSync(memoryPath) && SHARED_GIST_ID) {
      const content = fs.readFileSync(memoryPath, 'utf8');
      await pushGist(SHARED_GIST_ID, 'OpenClaw shared memory', [{ path: 'MEMORY.md', content }], deviceId);
      logger.info(`[${deviceId}] Pushed shared MEMORY.md`);
    }

    logger.info(`[${deviceId}] Sync complete`);
  } catch (err) {
    logger.error(`[${deviceId}] Sync failed: ${err.message}`);
    if (err.response) {
      logger.error(`GitHub API ${err.response.status}: ${JSON.stringify(err.response.data)}`);
    }
    process.exit(1);
  }
}

if (require.main === module) {
  sync().then(() => process.exit(0));
}

module.exports = { sync, getDeviceId };
