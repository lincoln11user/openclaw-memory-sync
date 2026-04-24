require('dotenv').config();
const chokidar = require('chokidar');
const { sync } = require('./sync');
const path = require('path');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.plain()),
  transports: [new winston.transports.Console()]
});

const MEMORY_DIR = process.env.MEMORY_DIR || path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw/memory');
const DEBOUNCE_MS = 5000;

let timer = null;
let pendingFiles = [];

const watcher = chokidar.watch(path.join(MEMORY_DIR, '**/*.md'), {
  ignoreInitial: true,
  persistent: true,
  awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 200 }
});

function scheduleSync() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    logger.info(`File watcher: triggering sync (${pendingFiles.length} files changed)`);
    pendingFiles = [];
    await sync();
  }, DEBOUNCE_MS);
}

watcher.on('change', file => {
  pendingFiles.push(file);
  scheduleSync();
});

watcher.on('add', file => {
  pendingFiles.push(file);
  scheduleSync();
});

watcher.on('error', err => logger.error(`Watcher error: ${err.message}`));

logger.info(`Watching ${MEMORY_DIR} for changes...`);
