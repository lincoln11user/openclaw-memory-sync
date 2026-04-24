require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { simpleGit } = require('simple-git');
const { v4: uuidv4 } = require('uuid');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.plain()),
  transports: [new winston.transports.Console()]
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const SYNC_SECRET = process.env.SYNC_SECRET || 'change-me-in-production';
const PORT = process.env.PORT || 3000;
const MEMORY_DIR = process.env.MEMORY_DIR || path.join(__dirname, '../../memory-store');
const DEVICE_DB = path.join(MEMORY_DIR, 'devices.json');

let devices = {};
let lastSyncTimestamp = Date.now();

// ─── Persistence ────────────────────────────────────────────────────────────────

function loadDevices() {
  if (fs.existsSync(DEVICE_DB)) {
    try {
      devices = JSON.parse(fs.readFileSync(DEVICE_DB, 'utf8'));
    } catch (e) {
      devices = {};
    }
  }
}

function saveDevices() {
  fs.mkdirSync(MEMORY_DIR, { recursive: true });
  fs.writeFileSync(DEVICE_DB, JSON.stringify(devices, null, 2));
}

// ─── Auth Middleware ──────────────────────────────────────────────────────────

function auth(req, res, next) {
  const token = req.headers['authorization'];
  if (!token || !token.startsWith('Bearer ') || token.slice(7) !== SYNC_SECRET) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  next();
}

// ─── Routes ────────────────────────────────────────────────────────────────────

// Health check
app.get('/health', (req, res) => {
  res.json({ ok: true, lastSync: lastSyncTimestamp });
});

// Get latest memory state (for pull)
app.get('/memory/pull', auth, (req, res) => {
  const since = parseInt(req.query.since) || 0;
  loadDevices();

  const memoryPath = path.join(MEMORY_DIR, 'memory');
  const result = { files: [], timestamp: lastSyncTimestamp };

  if (!fs.existsSync(memoryPath)) {
    return res.json(result);
  }

  const files = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else if (stat.mtimeMs > since) {
        const rel = path.relative(memoryPath, full);
        files.push({ path: rel, content: fs.readFileSync(full, 'utf8'), updatedAt: stat.mtimeMs });
      }
    }
  }
  walk(memoryPath);

  result.files = files;
  res.json(result);
});

// Push memory updates
app.post('/memory/push', auth, async (req, res) => {
  const { files = [], deviceId } = req.body;
  if (!deviceId) return res.status(400).json({ ok: false, error: 'deviceId required' });

  loadDevices();

  // Update device last-seen
  devices[deviceId] = { lastSeen: Date.now(), id: deviceId };
  saveDevices();

  const memoryPath = path.join(MEMORY_DIR, 'memory');
  fs.mkdirSync(memoryPath, { recursive: true });

  const conflicts = [];
  const pushedFiles = [];

  for (const file of files) {
    // Sanitize path to prevent path traversal
    const safe = file.path.replace(/\.\./g, '').replace(/^memory\//, '');
    const fullPath = path.join(memoryPath, safe);
    const dir = path.dirname(fullPath);
    fs.mkdirSync(dir, { recursive: true });

    const existing = fs.existsSync(fullPath) ? fs.readFileSync(fullPath, 'utf8') : '';
    // Simple last-write-wins for non-MEMORY.md, 3-way for MEMORY.md
    if (safe === 'MEMORY.md' && existing && existing !== file.content) {
      // Check for conflict by diffing
      const existingLines = existing.split('\n');
      const newLines = file.content.split('\n');
      const conflictLines = [];
      for (let i = 0; i < Math.max(existingLines.length, newLines.length); i++) {
        if (existingLines[i] !== newLines[i] && i < existingLines.length && i < newLines.length) {
          conflictLines.push(`<<<<<< LOCAL (device:${deviceId})`);
          conflictLines.push(newLines[i] || '');
          conflictLines.push(`======`);
          conflictLines.push(existingLines[i] || '');
          conflictLines.push(`>>>>>> REMOTE`);
        }
      }
      if (conflictLines.length > 0) {
        const merged = existing + '\n[CONFLICT from ' + deviceId + ']\n' + conflictLines.join('\n');
        fs.writeFileSync(fullPath, merged);
        conflicts.push(safe);
      } else {
        fs.writeFileSync(fullPath, file.content);
      }
    } else {
      fs.writeFileSync(fullPath, file.content);
    }
    pushedFiles.push(safe);
  }

  lastSyncTimestamp = Date.now();

  logger.info(`Push from ${deviceId}: ${pushedFiles.length} files${conflicts.length ? ', conflicts: ' + conflicts.join(',') : ''}`);

  res.json({ ok: true, pushed: pushedFiles.length, conflicts });
});

// Get memory state overview
app.get('/memory/state', auth, (req, res) => {
  loadDevices();
  res.json({ devices, lastSync: lastSyncTimestamp });
});

// Serve memory store as a git-compatible bundle (for agent git clone)
app.get('/memory/bundle', auth, (req, res) => {
  const bundlePath = path.join(MEMORY_DIR, 'memory-bundle');
  res.json({ message: 'Bundle endpoint — agents should use git clone with server credentials', bundlePath });
});

app.listen(PORT, () => {
  logger.info(`OpenClaw Memory Sync Server running on port ${PORT}`);
  loadDevices();
});
