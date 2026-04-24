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

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:3000';
const SYNC_SECRET = process.env.SYNC_SECRET || 'change-me';
const MEMORY_DIR = process.env.MEMORY_DIR || path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw/memory');
const DEVICE_ID_FILE = path.join(MEMORY_DIR, '.device-id');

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

// ─── API helpers ───────────────────────────────────────────────────────────────

const api = axios.create({ baseURL: SERVER_URL, timeout: 15000 });

async function apiFetch(path, method = 'GET', data) {
  const res = await api({ url: path, method, data, headers: { Authorization: `Bearer ${SYNC_SECRET}` } });
  return res.data;
}

// ─── Core sync logic ───────────────────────────────────────────────────────────

async function pushFiles(files) {
  // files: [{path, content, updatedAt}]
  return apiFetch('/memory/push', 'POST', { files, deviceId: getDeviceId() });
}

async function pullFiles(since = 0) {
  return apiFetch(`/memory/pull?since=${since}`, 'GET');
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

// ─── Sync ────────────────────────────────────────────────────────────────────────

async function sync() {
  const deviceId = getDeviceId();
  logger.info(`[${deviceId}] Starting sync with ${SERVER_URL}`);

  try {
    // 1. Pull remote state
    const remote = await pullFiles(0);
    const remoteFiles = remote.files || [];
    logger.info(`[${deviceId}] Remote has ${remoteFiles.length} files`);

    // 2. Get local files
    const localFiles = walkMemoryDir(MEMORY_DIR);
    logger.info(`[${deviceId}] Local has ${localFiles.length} files`);

    // 3. Push local-only or locally-updated files
    const remotePaths = new Set(remoteFiles.map(f => f.path));
    const remoteByPath = new Map(remoteFiles.map(f => [f.path, f]));

    const toPush = [];
    for (const lf of localFiles) {
      const rf = remoteByPath.get(lf.path);
      if (!rf || rf.updatedAt < lf.updatedAt) {
        toPush.push(lf);
      }
    }

    if (toPush.length > 0) {
      const pushResult = await pushFiles(toPush);
      logger.info(`[${deviceId}] Pushed ${toPush.length} files → conflicts: ${pushResult.conflicts?.join(', ') || 'none'}`);
    } else {
      logger.info(`[${deviceId}] Nothing to push`);
    }

    // 4. Pull remote-only or remotely-updated files
    const localPaths = new Set(localFiles.map(f => f.path));
    const localByPath = new Map(localFiles.map(f => [f.path, f]));

    for (const rf of remoteFiles) {
      if (!localPaths.has(rf.path) || rf.updatedAt > (localByPath.get(rf.path)?.updatedAt || 0)) {
        const safe = rf.path.replace(/\.\./g, '');
        const fullPath = path.join(MEMORY_DIR, safe);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, rf.content);
        logger.info(`[${deviceId}] Pulled ${rf.path}`);
      }
    }

    logger.info(`[${deviceId}] Sync complete`);
  } catch (err) {
    logger.error(`[${deviceId}] Sync failed: ${err.message}`);
    process.exit(1);
  }
}

// ─── CLI ───────────────────────────────────────────────────────────────────────

if (require.main === module) {
  sync().then(() => process.exit(0));
}

module.exports = { sync, getDeviceId };
