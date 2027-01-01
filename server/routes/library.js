// server/routes/library.js
// The therapist's own exercise library: picture, name, instructions, equipment and type.
// No sets / reps / weight here: those are filled for each patient when the exercise is added.
// The picture is kept once per library exercise; adding it to a plan copies it as today.
const router = require('express').Router();
const crypto = require('crypto');
const { pool } = require('../pg');
const { authTherapist } = require('../middleware/auth');
const { imgLink, resolveImgInput } = require('../services/images');
const { EXERCISE_TYPES } = require('../services/exerciseTypes');

function typesOf(r) {
  let extra = [];
  try { extra = JSON.parse(r.extra_types || '[]'); } catch { extra = []; }
  return [r.type, ...(Array.isArray(extra) ? extra : [])].filter((t, i, a) => EXERCISE_TYPES.includes(t) && a.indexOf(t) === i);
}

function parseItem(r, req) {
  return {
    id: r.id,
    type: r.type,
    types: typesOf(r),
    name: r.name,
    description: r.description || '',
    equipment: r.equipment || '',
    notes: r.notes || '',
    link: r.link || '',
    body_area: r.body_area || '',
    aerobic_equipment: r.aerobic_equipment || null,
    img_data: r.img_hash ? imgLink(req, r.img_hash) : (r.img_data || ''),
    img_split: !!r.img_split,
    updated_at: r.updated_at,
  };
}

const str = (v, max = 2000) => String(v ?? '').trim().slice(0, max);

function cleanBody(b) {
  // One or more types; the first is the main one
  const asked = Array.isArray(b.types) && b.types.length ? b.types : [b.type];
  const types = asked.filter((t, i, a) => EXERCISE_TYPES.includes(t) && a.indexOf(t) === i);
  const type = types[0] || null;
  const name = str(b.name, 200);
  if (!type) return { error: 'Choose a type' };
  if (!name) return { error: 'Please write an exercise name' };
  return {
    type, name,
    extra_types: types.length > 1 ? JSON.stringify(types.slice(1)) : null,
    description: str(b.description),
    equipment: str(b.equipment, 300),
    notes: str(b.notes),
    link: str(b.link, 1000) || null,
    body_area: str(b.body_area, 100),
    aerobic_equipment: b.aerobic_equipment ? str(b.aerobic_equipment, 2000) : null,
    img_split: !!b.img_split,
  };
}

router.use(authTherapist);

// GET /api/library -> all of this therapist's library exercises, newest first
router.get('/', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, type, extra_types, name, description, equipment, notes, link, body_area, aerobic_equipment,
              img_hash, img_split, updated_at
         FROM exercise_library WHERE therapist_id = $1 ORDER BY lower(name)`,
      [req.user.id]
    );
    res.json(rows.map(r => parseItem(r, req)));
  } catch (err) {
    console.error('[library] list:', err.message);
    res.status(500).json({ error: 'Could not load the library' });
  }
});

// POST /api/library -> add one exercise
router.post('/', async (req, res) => {
  const c = cleanBody(req.body || {});
  if (c.error) return res.status(400).json({ error: c.error });
  try {
    const img = await resolveImgInput(req.body.img_data);
    const id = crypto.randomUUID();
    const { rows } = await pool.query(
      `INSERT INTO exercise_library (id, therapist_id, type, name, description, equipment, notes, link, body_area,
         aerobic_equipment, img_data, img_split, extra_types)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [id, req.user.id, c.type, c.name, c.description, c.equipment, c.notes, c.link, c.body_area,
       c.aerobic_equipment, img, img ? c.img_split : false, c.extra_types]
    );
    res.status(201).json(parseItem(rows[0], req));
  } catch (err) {
    console.error('[library] add:', err.message);
    res.status(500).json({ error: 'Could not save the exercise' });
  }
});

// PUT /api/library/:id -> change one exercise (plans already given keep their own copy)
router.put('/:id', async (req, res) => {
  const c = cleanBody(req.body || {});
  if (c.error) return res.status(400).json({ error: c.error });
  try {
    const img = await resolveImgInput(req.body.img_data);
    const { rows } = await pool.query(
      `UPDATE exercise_library SET type=$3, name=$4, description=$5, equipment=$6, notes=$7, link=$8, body_area=$9,
         aerobic_equipment=$10, img_data=$11, img_split=$12, img_hash=NULL, extra_types=$13, updated_at=CURRENT_TIMESTAMP
       WHERE id=$1 AND therapist_id=$2 RETURNING *`,
      [req.params.id, req.user.id, c.type, c.name, c.description, c.equipment, c.notes, c.link, c.body_area,
       c.aerobic_equipment, img, img ? c.img_split : false, c.extra_types]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(parseItem(rows[0], req));
  } catch (err) {
    console.error('[library] update:', err.message);
    res.status(500).json({ error: 'Could not save the exercise' });
  }
});

// DELETE /api/library/:id -> remove from the library only (plans keep their exercises)
router.delete('/:id', async (req, res) => {
  try {
    const removed = await deleteItems(req.user.id, [req.params.id]);
    if (!removed) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error('[library] delete:', err.message);
    res.status(500).json({ error: 'Could not delete the exercise' });
  }
});

// Delete library exercises and, unless they were repeats, remember their picture and name
// so "Add them" from plans does not offer them again. Plans keep their own exercises.
async function deleteItems(therapistId, ids, { remember = true } = {}) {
  const { rows } = await pool.query(
    'DELETE FROM exercise_library WHERE therapist_id = $1 AND id = ANY($2) RETURNING name, img_hash', [therapistId, ids]);
  if (remember) await dismissKeys(therapistId, rows);
  return rows.length;
}

async function dismissKeys(therapistId, items) {
  const keys = new Set();
  for (const r of items) {
    if (r.img_hash) keys.add('h:' + r.img_hash);
    const n = normName(r.name);
    if (n) keys.add('n:' + n);
  }
  if (keys.size) {
    await pool.query(
      `INSERT INTO library_dismissed (therapist_id, key) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
      [therapistId, [...keys]]);
  }
}

// Two exercises are the same when they have the same picture (same SHA-256)
// or the same name, ignoring capitals, spaces and punctuation.
const normName = n => String(n || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The exercises already in this therapist's plans that have a picture and are not in the
// library yet: one per picture and one per name (the newest).
async function plansToAdd(therapistId) {
  const lib = await pool.query('SELECT name, img_hash FROM exercise_library WHERE therapist_id = $1', [therapistId]);
  const seenHash = new Set(lib.rows.map(r => r.img_hash).filter(Boolean));
  const seenName = new Set(lib.rows.map(r => normName(r.name)).filter(Boolean));
  const gone = await pool.query('SELECT key FROM library_dismissed WHERE therapist_id = $1', [therapistId]);
  for (const { key } of gone.rows) (key.startsWith('h:') ? seenHash : seenName).add(key.slice(2));
  const { rows } = await pool.query(
    `SELECT e.id, e.type, trim(e.name) AS name, e.img_hash
       FROM exercises e JOIN patients p ON p.id = e.patient_id
      WHERE p.therapist_id = $1 AND trim(e.name) <> '' AND e.img_hash IS NOT NULL
      ORDER BY e.day_key DESC, e.created_at DESC`,
    [therapistId]
  );
  const out = [];
  for (const r of rows) {
    const n = normName(r.name);
    if (!EXERCISE_TYPES.includes(r.type) || !n || seenHash.has(r.img_hash) || seenName.has(n)) continue;
    seenHash.add(r.img_hash); seenName.add(n);
    out.push(r);
  }
  return out;
}

// GET /api/library/from-plans -> how many could be added
router.get('/from-plans', async (req, res) => {
  try {
    res.json({ count: (await plansToAdd(req.user.id)).length });
  } catch (err) {
    console.error('[library] from-plans count:', err.message);
    res.status(500).json({ error: 'Could not check your plans' });
  }
});

// POST /api/library/from-plans -> add them (pictures and words only, no numbers)
router.post('/from-plans', async (req, res) => {
  try {
    const picks = await plansToAdd(req.user.id);
    for (const r of picks) {
      await pool.query(
        `INSERT INTO exercise_library (id, therapist_id, type, name, description, equipment, notes, link, body_area,
           aerobic_equipment, img_data, img_split, img_hash)
         SELECT $1, $2, e.type, trim(e.name), coalesce(e.description,''), coalesce(e.equipment,''), coalesce(e.notes,''),
                e.link, coalesce(e.body_area,''), e.aerobic_equipment, e.img_data, coalesce(e.img_split, false), e.img_hash
           FROM exercises e WHERE e.id = $3`,
        [crypto.randomUUID(), req.user.id, r.id]
      );
    }
    res.json({ added: picks.length });
  } catch (err) {
    console.error('[library] from-plans:', err.message);
    res.status(500).json({ error: 'Could not add your exercises' });
  }
});

// Library exercises that repeat an earlier one (same picture or same name); the oldest is kept.
async function duplicates(therapistId) {
  const { rows } = await pool.query(
    'SELECT id, name, img_hash FROM exercise_library WHERE therapist_id = $1 ORDER BY created_at, id', [therapistId]);
  const seenHash = new Set(), seenName = new Set(), dups = [];
  for (const r of rows) {
    const n = normName(r.name);
    if ((r.img_hash && seenHash.has(r.img_hash)) || (n && seenName.has(n))) dups.push({ id: r.id, name: r.name });
    else { if (r.img_hash) seenHash.add(r.img_hash); if (n) seenName.add(n); }
  }
  return dups;
}

// GET /api/library/duplicates -> the repeats that "Remove duplicates" would delete
router.get('/duplicates', async (req, res) => {
  try { res.json(await duplicates(req.user.id)); }
  catch (err) { console.error('[library] duplicates:', err.message); res.status(500).json({ error: 'Could not check for repeats' }); }
});

// POST /api/library/remove-duplicates { ids } -> deletes only the ids sent that are still repeats
router.post('/remove-duplicates', async (req, res) => {
  const sent = new Set(Array.isArray(req.body?.ids) ? req.body.ids.map(String) : []);
  if (!sent.size) return res.status(400).json({ error: 'Nothing to remove' });
  try {
    const ids = (await duplicates(req.user.id)).map(d => d.id).filter(id => sent.has(id));
    const removed = ids.length ? await deleteItems(req.user.id, ids, { remember: false }) : 0;
    res.json({ removed });
  } catch (err) {
    console.error('[library] remove-duplicates:', err.message);
    res.status(500).json({ error: 'Could not remove the repeats' });
  }
});

// POST /api/library/from-plans/dismiss -> "Not now": stop offering the exercises offered now
router.post('/from-plans/dismiss', async (req, res) => {
  try {
    const picks = await plansToAdd(req.user.id);
    await dismissKeys(req.user.id, picks);
    res.json({ dismissed: picks.length });
  } catch (err) {
    console.error('[library] dismiss:', err.message);
    res.status(500).json({ error: 'Could not save that' });
  }
});

// POST /api/library/delete-many { ids } -> delete several library exercises at once
router.post('/delete-many', async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 2000) : [];
  if (!ids.length) return res.status(400).json({ error: 'Nothing to delete' });
  try {
    res.json({ removed: await deleteItems(req.user.id, ids) });
  } catch (err) {
    console.error('[library] delete-many:', err.message);
    res.status(500).json({ error: 'Could not delete them' });
  }
});

module.exports = router;
