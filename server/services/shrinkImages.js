// One-time shrink of exercise photos that were saved at full camera size.
// Runs in the background after the server starts. For each photo over 150 KB
// (GIFs left alone) it keeps the original in table exercise_images_backup and
// saves a 1000-pixel JPEG instead. A photo already in the backup table is not
// touched again, so the job does its work once.
const { pool } = require('../pg');

let sharp = null;
try { sharp = require('sharp'); } catch { /* library missing: job is skipped */ }

const MIN_BYTES = 150 * 1024;

async function shrinkStoredImages() {
  if (!sharp) { console.log('[images] sharp not available, shrink skipped'); return; }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS exercise_images_backup (
      id TEXT PRIMARY KEY,
      img_data TEXT,                      -- the original; NULL when it was checked and left as it was
      backed_up_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const { rows } = await pool.query(`
    SELECT e.id FROM exercises e
    LEFT JOIN exercise_images_backup b ON b.id = e.id
    WHERE b.id IS NULL AND e.img_data IS NOT NULL AND length(e.img_data) > $1
    ORDER BY e.id`, [MIN_BYTES]);
  if (!rows.length) { console.log('[images] no large photos to shrink'); return; }

  let changed = 0, kept = 0, before = 0, after = 0;
  for (const { id } of rows) {
    const { rows: r } = await pool.query('SELECT img_data FROM exercises WHERE id = $1', [id]);
    const data = r[0]?.img_data;
    if (!data) continue;
    before += data.length;

    const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s.exec(data);
    let out = null;
    if (m && m[1] !== 'image/gif') {
      try {
        const buf = await sharp(Buffer.from(m[2], 'base64'))
          .rotate()                                   // follow the camera's orientation
          .resize({ width: 1000, height: 1000, fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 80, mozjpeg: true })
          .toBuffer();
        out = 'data:image/jpeg;base64,' + buf.toString('base64');
      } catch (e) {
        console.log(`[images] could not read image of exercise ${id}: ${e.message}`);
      }
    }

    if (out && out.length < data.length) {
      await pool.query(
        'INSERT INTO exercise_images_backup (id, img_data) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
        [id, data]);
      await pool.query('UPDATE exercises SET img_data = $1 WHERE id = $2 AND img_data = $3', [out, id, data]);
      after += out.length; changed++;
    } else {
      await pool.query(
        'INSERT INTO exercise_images_backup (id, img_data) VALUES ($1, NULL) ON CONFLICT (id) DO NOTHING', [id]);
      after += data.length; kept++;
    }
  }
  const mb = n => (n / 1048576).toFixed(1);
  console.log(`[images] shrunk ${changed} photos, kept ${kept}: ${mb(before)} MB -> ${mb(after)} MB (originals in exercise_images_backup)`);
}

module.exports = { shrinkStoredImages };
