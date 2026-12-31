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

function parseItem(r, req) {
  return {
    id: r.id,
    type: r.type,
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
  const type = EXERCISE_TYPES.includes(b.type) ? b.type : null;
  const name = str(b.name, 200);
  if (!type) return { error: 'Choose a type' };
  if (!name) return { error: 'Please write an exercise name' };
  return {
    type, name,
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
      `SELECT id, type, name, description, equipment, notes, link, body_area, aerobic_equipment,
              img_hash, CASE WHEN img_hash IS NULL THEN img_data END AS img_data, img_split, updated_at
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
         aerobic_equipment, img_data, img_split)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [id, req.user.id, c.type, c.name, c.description, c.equipment, c.notes, c.link, c.body_area,
       c.aerobic_equipment, img, img ? c.img_split : false]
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
         aerobic_equipment=$10, img_data=$11, img_split=$12, updated_at=CURRENT_TIMESTAMP
       WHERE id=$1 AND therapist_id=$2 RETURNING *`,
      [req.params.id, req.user.id, c.type, c.name, c.description, c.equipment, c.notes, c.link, c.body_area,
       c.aerobic_equipment, img, img ? c.img_split : false]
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
    const { rowCount } = await pool.query('DELETE FROM exercise_library WHERE id=$1 AND therapist_id=$2', [req.params.id, req.user.id]);
    if (!rowCount) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error('[library] delete:', err.message);
    res.status(500).json({ error: 'Could not delete the exercise' });
  }
});

// The exercises already in this therapist's plans, one per name + type (the newest),
// that are not in the library yet.
const FROM_PLANS_SQL = `
  SELECT DISTINCT ON (e.type, lower(trim(e.name)))
         e.type, trim(e.name) AS name, e.description, e.equipment, e.notes, e.link, e.body_area,
         e.aerobic_equipment, e.img_data, e.img_split
    FROM exercises e
    JOIN patients p ON p.id = e.patient_id
   WHERE p.therapist_id = $1 AND trim(e.name) <> ''
     AND NOT EXISTS (
       SELECT 1 FROM exercise_library l
        WHERE l.therapist_id = $1 AND l.type = e.type AND lower(trim(l.name)) = lower(trim(e.name)))
   ORDER BY e.type, lower(trim(e.name)), (e.img_data IS NOT NULL AND e.img_data <> '') DESC, e.day_key DESC, e.created_at DESC`;

// GET /api/library/from-plans -> how many could be added
router.get('/from-plans', async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM (${FROM_PLANS_SQL}) x`, [req.user.id]);
    res.json({ count: rows[0].n });
  } catch (err) {
    console.error('[library] from-plans count:', err.message);
    res.status(500).json({ error: 'Could not check your plans' });
  }
});

// POST /api/library/from-plans -> add them (pictures and words only, no numbers)
router.post('/from-plans', async (req, res) => {
  try {
    const { rows } = await pool.query(FROM_PLANS_SQL, [req.user.id]);
    let added = 0;
    for (const r of rows) {
      if (!EXERCISE_TYPES.includes(r.type)) continue;
      await pool.query(
        `INSERT INTO exercise_library (id, therapist_id, type, name, description, equipment, notes, link, body_area,
           aerobic_equipment, img_data, img_split)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [crypto.randomUUID(), req.user.id, r.type, r.name, r.description || '', r.equipment || '', r.notes || '',
         r.link || null, r.body_area || '', r.aerobic_equipment || null, r.img_data || null, !!(r.img_data && r.img_split)]
      );
      added++;
    }
    res.json({ added });
  } catch (err) {
    console.error('[library] from-plans:', err.message);
    res.status(500).json({ error: 'Could not add your exercises' });
  }
});

module.exports = router;
