// Nightly backup of the whole database to the owner's Google Drive.
//
// Once a night (after 03:00 Israel time) the server copies every table to one
// file, locks it with BACKUP_PASSWORD (see backupCrypto.js) and sends it to the
// owner's own Google Apps Script web app (BACKUP_DRIVE_URL), which saves it in a
// private Drive folder and removes copies older than 14 days.
// If either setting is missing, nothing is sent.
// Restore: server/scripts/restore-backup.js
const pgTypes = require('pg').types;
const { pool } = require('../pg');
const { encryptBackup } = require('./backupCrypto');

const TZ = 'Asia/Jerusalem';
const RUN_AFTER_HOUR = 3;
const CHECK_EVERY_MS = 60 * 60 * 1000;

function israelParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

async function ensureTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS backup_runs (
      id SERIAL PRIMARY KEY,
      ran_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      backup_date TEXT,          -- Israel date of the night it covers
      ok BOOLEAN,
      bytes INTEGER,
      message TEXT
    );
  `);
}

async function dumpDatabase() {
  const { rows: tables } = await pool.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name`);
  // Dates and times are kept exactly as the database writes them (no time zone shifts).
  const RAW = new Set([1082, 1083, 1114, 1184]);
  const types = { getTypeParser: (oid, fmt) => (RAW.has(oid) ? v => v : pgTypes.getTypeParser(oid, fmt)) };
  const data = {};
  for (const { table_name } of tables) {
    const { rows } = await pool.query({ text: `SELECT * FROM "${table_name}"`, types });
    data[table_name] = rows;
  }
  return { app: 'strongflow', version: 1, created_at: new Date().toISOString(), tables: data };
}

async function sendToDrive(url, fileName, buf) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ name: fileName, data: buf.toString('base64') }),
    redirect: 'follow',
    signal: AbortSignal.timeout(180000),
  });
  const text = await res.text();
  let out = null;
  try { out = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok || !out || out.ok !== true) {
    throw new Error(`Drive did not confirm the save (HTTP ${res.status})${out && out.error ? ': ' + out.error : ''}`);
  }
  return out;
}

let running = false;

async function runBackup({ force = false } = {}) {
  const url = process.env.BACKUP_DRIVE_URL;
  const password = process.env.BACKUP_PASSWORD;
  if (!url || !password) return { skipped: 'not set up' };
  if (String(password).length < 10) {
    console.log('[backup] BACKUP_PASSWORD is shorter than 10 characters, backup skipped');
    return { skipped: 'password too short' };
  }
  if (running) return { skipped: 'already running' };
  running = true;
  const { date } = israelParts();
  try {
    await ensureTable();
    if (!force) {
      const { rows } = await pool.query(
        'SELECT 1 FROM backup_runs WHERE backup_date = $1 AND ok = TRUE LIMIT 1', [date]);
      if (rows.length) return { skipped: 'done today' };
    }
    const dump = await dumpDatabase();
    const counts = Object.entries(dump.tables).map(([t, r]) => `${t}:${r.length}`).join(' ');
    const buf = encryptBackup(dump, password);
    const label = (process.env.BACKUP_LABEL || 'strongflow').replace(/[^a-z0-9-]/gi, '');
    const fileName = `${label}-backup-${date}.enc`;
    const out = await sendToDrive(url, fileName, buf);
    await pool.query(
      'INSERT INTO backup_runs (backup_date, ok, bytes, message) VALUES ($1, TRUE, $2, $3)',
      [date, buf.length, `saved ${fileName}`]);
    console.log(`[backup] saved ${fileName} to Drive, ${(buf.length / 1024 / 1024).toFixed(1)} MB, ` +
      `${out.removed || 0} old copies removed. Rows: ${counts}`);
    return { ok: true, fileName, bytes: buf.length };
  } catch (err) {
    console.error('[backup] failed:', err.message);
    try {
      await pool.query(
        'INSERT INTO backup_runs (backup_date, ok, bytes, message) VALUES ($1, FALSE, NULL, $2)',
        [date, String(err.message).slice(0, 500)]);
    } catch { /* ignore */ }
    return { ok: false, error: err.message };
  } finally {
    running = false;
  }
}

async function checkAndRun() {
  if (israelParts().hour < RUN_AFTER_HOUR) return;
  await runBackup();
}

function startNightlyBackup() {
  if (!process.env.BACKUP_DRIVE_URL || !process.env.BACKUP_PASSWORD) {
    console.log('[backup] not set up (BACKUP_DRIVE_URL / BACKUP_PASSWORD missing), nightly backup off');
    return;
  }
  console.log('[backup] nightly backup on, runs after 03:00 Israel time');
  setTimeout(() => checkAndRun().catch(() => {}), 60 * 1000);
  setInterval(() => checkAndRun().catch(() => {}), CHECK_EVERY_MS);
}

module.exports = { startNightlyBackup, runBackup, dumpDatabase };
