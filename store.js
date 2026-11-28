'use strict';
// Stockage JSON simple sur disque (usage personnel, une seule instance).
const fs = require('fs');
const path = require('path');
const config = require('./config');

fs.mkdirSync(config.dataDir, { recursive: true });

const mem = {};
const timers = {};

function file(name) { return path.join(config.dataDir, name + '.json'); }

function load(name, def) {
  if (mem[name] !== undefined) return mem[name];
  try { mem[name] = JSON.parse(fs.readFileSync(file(name), 'utf8')); }
  catch { mem[name] = def; }
  return mem[name];
}

function save(name, value) {
  mem[name] = value;
  clearTimeout(timers[name]);
  timers[name] = setTimeout(() => flush(name), 300);
}

function flush(name) {
  if (mem[name] === undefined) return;
  const tmp = file(name) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(mem[name]));
  fs.renameSync(tmp, file(name));
}

function flushAll() { for (const n of Object.keys(mem)) { clearTimeout(timers[n]); flush(n); } }
process.on('SIGTERM', () => { flushAll(); process.exit(0); });
process.on('SIGINT', () => { flushAll(); process.exit(0); });

module.exports = { load, save, flushAll };
