// Restore a StrongFlow backup file into an EMPTY database.
//
// Check a file (no database needed):
//   BACKUP_PASSWORD=... node server/scripts/restore-backup.js --check strongflow-backup-2027-01-01.enc
// Restore into a new, empty database:
//   BACKUP_PASSWORD=... DATABASE_URL=... node server/scripts/restore-backup.js strongflow-backup-2027-01-01.enc
//
// It refuses to write into a database that already has data, so it can't
// overwrite the live app by mistake.
const fs = require('fs');
const path = require('path');
const { decryptBackup } = require('../services/backupCrypto');

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const file = args.find(a => !a.startsWith('--'));
  if (!file) throw new Error('Give the backup file: node server/scripts/restore-backup.js [--check] <file.enc>');
  if (!process.env.BACKUP_PASSWORD) throw new Error('Set BACKUP_PASSWORD first');

  const dump = decryptBackup(fs.readFileSync(path.resolve(file)), process.env.BACKUP_PASSWORD);
  if (dump.app !== 'strongflow' || !dump.tables) throw new Error('Not a StrongFlow backup');
  console.log(`Backup made ${dump.created_at}`);
  for (const [t, rows] of Object.entries(dump.tables)) console.log(`  ${t}: ${rows.length} rows`);
  if (checkOnly) return;

  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the new, empty database');
  const { pool, testPgConnection } = require('../pg');
  await testPgConnection(); // creates the app's tables
  await pool.query(`CREATE TABLE IF NOT EXISTS exercise_images_backup (
    id TEXT PRIMARY KEY, img_data TEXT, backed_up_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS backup_runs (
    id SERIAL PRIMARY KEY, ran_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, backup_date TEXT,
    ok BOOLEAN, bytes INTEGER, message TEXT)`);

  const { rows: existing } = await pool.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
  const have = new Set(existing.map(r => r.table_name));
  const names = Object.keys(dump.tables).filter(t => {
    if (!have.has(t)) { console.log(`  skipped ${t}: no such table in this version of the app`); return false; }
    return true;
  });
  for (const t of names) {
    const { rows } = await pool.query(`SELECT 1 FROM "${t}" LIMIT 1`);
    if (rows.length) throw new Error(`Table ${t} already has data. Restore only into a new, empty database.`);
  }

  // Parents before children (foreign keys).
  const { rows: fks } = await pool.query(`
    SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent
    FROM pg_constraint c WHERE c.contype = 'f'`);
  const order = [];
  const seen = new Set();
  const visit = (t, stack = new Set()) => {
    if (seen.has(t) || stack.has(t)) return;
    stack.add(t);
    for (const fk of fks) if (fk.child === t && fk.parent !== t && names.includes(fk.parent)) visit(fk.parent, stack);
    seen.add(t);
    order.push(t);
  };
  names.forEach(t => visit(t));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const t of order) {
      const rows = dump.tables[t];
      for (let i = 0; i < rows.length; i += 200) {
        await client.query(
          `INSERT INTO "${t}" SELECT * FROM json_populate_recordset(NULL::"${t}", $1::json)`,
          [JSON.stringify(rows.slice(i, i + 200))]);
      }
      console.log(`  restored ${t}: ${rows.length}`);
    }
    // Serial counters continue after the restored ids.
    const { rows: seqs } = await client.query(`
      SELECT table_name, column_name, pg_get_serial_sequence(format('%I', table_name), column_name) AS seq
      FROM information_schema.columns
      WHERE table_schema = 'public' AND column_default LIKE 'nextval(%'`);
    for (const s of seqs) {
      if (!s.seq) continue;
      await client.query(
        `SELECT setval($1, COALESCE((SELECT MAX("${s.column_name}") FROM "${s.table_name}"), 0) + 1, false)`,
        [s.seq]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  console.log('Restore finished.');
  await pool.end();
}

main().catch(err => { console.error('Restore failed:', err.message); process.exit(1); });
