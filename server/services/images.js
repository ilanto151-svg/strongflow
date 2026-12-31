// Exercise photos are kept in the database as data URLs (exercises.img_data).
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

// The photo with this SHA-256: from a plan's exercise, or else from the therapist's library.
async function findImg(hash) {
  const { rows } = await pool.query('SELECT img_data FROM exercises WHERE img_hash = $1 LIMIT 1', [hash]);
  if (rows[0]?.img_data) return rows[0].img_data;
  try {
    const lib = await pool.query('SELECT img_data FROM exercise_library WHERE img_hash = $1 LIMIT 1', [hash]);
    return lib.rows[0]?.img_data || null;
  } catch (err) {
    if (err.code === '42P01') return null; // library table not made yet
    throw err;
  }
}

module.exports = { imgLink, resolveImgInput, findImg, LINK_RE };
