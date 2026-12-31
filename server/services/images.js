// Exercise photos are kept in the database as data URLs, once each, in exercise_images.
// Lists send a short link instead of the photo itself, so plans load fast and the
// phone keeps each photo after the first time. The link is the photo's own
// SHA-256 (exercises.img_hash, kept up to date by a database trigger), so it can't
// be guessed and never changes for the same photo.
const { pool } = require('../pg');

const LINK_RE = /\/api\/img\/([a-f0-9]{64})$/;

function imgLink(req, hash) {
  return `${req.protocol}://${req.get('host')}/api/img/${hash}`;
}

// What to store for an img_data value the browser sent:
//  - a new photo (data URL)   -> stored as it is
//  - our own link             -> the photo it points to (unchanged photo, or a copy)
//  - empty                    -> no photo
async function resolveImgInput(value) {
  if (!value) return null;
  const s = String(value);
  const m = s.match(LINK_RE);
  if (!m) return s.startsWith('data:') ? s : null;
  return findImg(m[1]);
}

// The photo with this SHA-256. Since 2026-12-31 each photo is kept once, in exercise_images;
// plan and library rows keep only its hash. Older rows that still hold their own copy are read too.
async function findImg(hash) {
  const one = await pool.query('SELECT img_data FROM exercise_images WHERE hash = $1', [hash]);
  if (one.rows[0]?.img_data) return one.rows[0].img_data;
  const { rows } = await pool.query(
    `SELECT img_data FROM exercises WHERE img_hash = $1 AND img_data IS NOT NULL AND img_data <> ''
     UNION ALL SELECT img_data FROM exercise_library WHERE img_hash = $1 AND img_data IS NOT NULL AND img_data <> '' LIMIT 1`,
    [hash]);
  return rows[0]?.img_data || null;
}

module.exports = { imgLink, resolveImgInput, findImg, LINK_RE };
