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
const DEBOUNCE_MS = 5000; // Wait 5s after last change before syncing

let timer = null;
let changedFiles = [];

const watcher = chokidar.watch(path.join(MEMORY_DIR, '**/*.md'), {
  ignoreInitial: true,
  persistent: true,
  awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 200 }
});

function debounceSync() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    logger.info(`File watcher: triggering sync for ${changedFiles.length} changed files`);
    changedFiles = [];
    await sync();
  }, DEBOUNCE_MS);
}

watcher.on('change', file => {
  logger.info(`Changed: ${path.relative(MEMORY_DIR, file)}`);
  changedFiles.push(file);
  debounceSync();
});

watcher.on('add', file => {
  logger.info(`Added: ${path.relative(MEMORY_DIR, file)}`);
  changedFiles.push(file);
  debounceSync();
});

watcher.on('error', err => logger.error(`Watcher error: ${err.message}`));

logger.info(`Watching ${MEMORY_DIR} for changes...`);
