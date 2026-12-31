// server/routes/exercises.js
const router = require('express').Router();
const { isTherapistsPatient: canAccessTherapist, canAccessPatient: canAccessAny } = require('../services/access');
const crypto = require('crypto');
const { authTherapist, authAny } = require('../middleware/auth');
const { imgLink, resolveImgInput } = require('../services/images');
const { q, atomic } = require('../services/tx');
const { EXERCISE_TYPES } = require('../services/exerciseTypes');



function parseEx(r, req) {
  return {
    id: r.id,
    instance_id: r.instance_id,
    day_key: r.day_key,
    type: r.type,
    name: r.name,
    image: r.image,
    description: r.description,
    equipment: r.equipment,
    sets: r.sets,
    reps: r.reps,
    duration: r.duration,
    body_area: r.body_area,
    weight: r.weight || '',
    rest: r.rest || '',
    notes: r.notes,
    rpe: r.rpe,
    // Lists send a link to the photo (see services/images.js), not the photo itself.
    img_data: req && r.img_hash ? imgLink(req, r.img_hash) : r.img_data,
    img_url: r.img_url,
    link: r.link,
    intervals: r.intervals || '[]',
    set_overrides: r.set_overrides || null,
    distance: r.distance || '',
    speed: r.speed || '',
    aerobic_equipment: r.aerobic_equipment || null,
    img_split: !!r.img_split,
    sort_order: r.sort_order,
  };
}

// Parse the per-type targets JSON; returns {} when empty or broken.
function parseTypeTargets(text) {
  if (!text) return {};
  try {
    const obj = JSON.parse(text);
    return obj && typeof obj === 'object' ? obj : {};
  } catch { return {}; }
}

// Keep only known types with a whole RPE 0-10.
function cleanTypeTargets(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  EXERCISE_TYPES.forEach(t => {
    const v = obj[t];
    if (v === null || v === undefined || v === '') return;
    const n = Number(v);
    if (Number.isInteger(n) && n >= 0 && n <= 10) out[t] = n;
  });
  return out;
}

// ── Day-plan helper: copy the targets from one (patient, day_key) to another ──
async function copyDayPlan(srcPid, srcDayKey, dstPid, dstDayKey) {
  const { rows } = await q(
    'SELECT planned_rpe, planned_rpe_types FROM day_plans WHERE patient_id = $1 AND day_key = $2',
    [srcPid, srcDayKey]
  );
  if (!rows.length) return;
  const types = Object.keys(parseTypeTargets(rows[0].planned_rpe_types)).length ? rows[0].planned_rpe_types : null;
  if (rows[0].planned_rpe == null && !types) return;
  await q(
    `INSERT INTO day_plans (patient_id, day_key, planned_rpe, planned_rpe_types, updated_at)
     VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
     ON CONFLICT (patient_id, day_key)
     DO UPDATE SET planned_rpe = EXCLUDED.planned_rpe, planned_rpe_types = EXCLUDED.planned_rpe_types,
                   updated_at = CURRENT_TIMESTAMP`,
    [dstPid, dstDayKey, rows[0].planned_rpe, types]
  );
}

// Get all exercises for a patient — flat array
router.get('/:pid', authAny, async (req, res, next) => {
  try {
    const allowed = await canAccessAny(req.user, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const rows = await q(
      `SELECT * FROM exercises
       WHERE patient_id = $1
       ORDER BY day_key, sort_order, created_at`,
      [req.params.pid]
    );

    res.json(rows.rows.map(r => parseEx(r, req)));
  } catch (err) {
    next(err);
  }
});

// Get day plan for a specific day (read by therapist or patient)
router.get('/:pid/day-plan/:day_key', authAny, async (req, res, next) => {
  try {
    const allowed = await canAccessAny(req.user, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const { rows } = await q(
      'SELECT planned_rpe, planned_rpe_types FROM day_plans WHERE patient_id = $1 AND day_key = $2',
      [req.params.pid, req.params.day_key]
    );

    res.json({
      planned_rpe: rows[0]?.planned_rpe ?? null,
      planned_rpe_types: parseTypeTargets(rows[0]?.planned_rpe_types),
    });
  } catch (err) {
    next(err);
  }
});

// Upsert day plan (therapist only)
router.put('/:pid/day-plan/:day_key', authTherapist, async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const { planned_rpe, planned_rpe_types } = req.body;
    const rpe = (planned_rpe != null && planned_rpe !== '') ? Number(planned_rpe) : null;

    if (planned_rpe_types !== undefined) {
      // Per-type targets: they replace the single day target.
      const types = cleanTypeTargets(planned_rpe_types);
      const typesText = Object.keys(types).length ? JSON.stringify(types) : null;
      await q(
        `INSERT INTO day_plans (patient_id, day_key, planned_rpe, planned_rpe_types, updated_at)
         VALUES ($1, $2, NULL, $3, CURRENT_TIMESTAMP)
         ON CONFLICT (patient_id, day_key)
         DO UPDATE SET planned_rpe = NULL, planned_rpe_types = $3, updated_at = CURRENT_TIMESTAMP`,
        [req.params.pid, req.params.day_key, typesText]
      );
      return res.json({ ok: true });
    }

    await q(
      `INSERT INTO day_plans (patient_id, day_key, planned_rpe, updated_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
       ON CONFLICT (patient_id, day_key)
       DO UPDATE SET planned_rpe = $3, updated_at = CURRENT_TIMESTAMP`,
      [req.params.pid, req.params.day_key, rpe]
    );

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Add exercise
router.post('/:pid', authTherapist, async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const ex = req.body;
    const id = 'ex_' + crypto.randomUUID().slice(0, 8);
    const iid = ex.instance_id || ('i_' + crypto.randomUUID().slice(0, 8));

    // The same add sent twice (double tap, or a retry after a lost answer): keep one.
    if (ex.instance_id) {
      const dup = await q(
        'SELECT * FROM exercises WHERE patient_id = $1 AND day_key = $2 AND instance_id = $3 LIMIT 1',
        [req.params.pid, ex.day_key, ex.instance_id]);
      if (dup.rows[0]) return res.json(parseEx(dup.rows[0], req));
    }
    const imgData = await resolveImgInput(ex.img_data);

    const maxOrd = await q(
      'SELECT MAX(sort_order) AS m FROM exercises WHERE patient_id = $1 AND day_key = $2',
      [req.params.pid, ex.day_key]
    );

    const ord = ((maxOrd.rows[0] && maxOrd.rows[0].m) || 0) + 1;

    await q(
      `INSERT INTO exercises (
        id, patient_id, day_key, instance_id, type, name, image, description,
        equipment, sets, reps, duration, body_area, weight, rest, notes,
        rpe, img_data, img_url, link, intervals, set_overrides, sort_order, distance, speed, aerobic_equipment, img_split, img_hash
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28
      )`,
      [
        id,
        req.params.pid,
        ex.day_key,
        iid,
        ex.type,
        ex.name,
        ex.image || '',
        ex.description || '',
        ex.equipment || '',
        ex.sets || '',
        ex.reps || '',
        ex.duration || '',
        ex.body_area || '',
        ex.weight || '',
        ex.rest || '',
        ex.notes || '',
        (ex.rpe != null && ex.rpe !== '') ? Number(ex.rpe) : 5,
        imgData,
        ex.img_url || null,
        ex.link || null,
        ex.intervals || '[]',
        ex.set_overrides || null,
        ord,
        ex.distance || '',
        ex.speed || '',
        ex.aerobic_equipment || null,
        !!ex.img_split,
        ex.img_hash || null,
      ]
    );

    const inserted = await q(
      'SELECT * FROM exercises WHERE id = $1',
      [id]
    );

    res.json(parseEx(inserted.rows[0], req));
  } catch (err) {
    next(err);
  }
});

// Update exercise
// Save one exercise's fields (used by the single save and by the all-at-once save)
async function updateExercise(pid, iid, ex) {
    const imgData = await resolveImgInput(ex.img_data);

    await q(
      `UPDATE exercises
       SET
         name = $1,
         image = $2,
         description = $3,
         equipment = $4,
         sets = $5,
         reps = $6,
         duration = $7,
         body_area = $8,
         weight = $9,
         rest = $10,
         notes = $11,
         rpe = $12,
         img_data = $13,
         img_url = $14,
         link = $15,
         intervals = $16,
         set_overrides = $17,
         distance = $18,
         speed = $19,
         aerobic_equipment = $20,
         img_split = $21,
         img_hash = NULL
       WHERE instance_id = $22 AND patient_id = $23`,
      [
        ex.name,
        ex.image || '',
        ex.description || '',
        ex.equipment || '',
        ex.sets || '',
        ex.reps || '',
        ex.duration || '',
        ex.body_area || '',
        ex.weight || '',
        ex.rest || '',
        ex.notes || '',
        (ex.rpe != null && ex.rpe !== '') ? Number(ex.rpe) : 5,
        imgData,
        ex.img_url || null,
        ex.link || null,
        ex.intervals || '[]',
        ex.set_overrides || null,
        ex.distance || '',
        ex.speed || '',
        ex.aerobic_equipment || null,
        !!ex.img_split,
        iid,
        pid
      ]
    );
}

// Save several exercises at once, whole or nothing (Global Rules applies to many at a time).
// Must stay above PUT /:pid/:iid so "bulk" is not read as an exercise id.
router.put('/:pid/bulk', authTherapist, atomic(async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const items = req.body && req.body.exercises;
    if (!Array.isArray(items) || items.length === 0 || items.length > 200)
      return res.status(400).json({ error: 'exercises must be a list of 1 to 200' });
    if (items.some(ex => !ex || !ex.instance_id))
      return res.status(400).json({ error: 'Each exercise needs its instance_id' });

    for (const ex of items) await updateExercise(req.params.pid, ex.instance_id, ex);

    res.json({ ok: true, saved: items.length });
  } catch (err) {
    next(err);
  }
}));

router.put('/:pid/:iid', authTherapist, async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    await updateExercise(req.params.pid, req.params.iid, req.body);

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Bulk delete exercises by instance_ids (must be defined before /:pid/:iid)
router.delete('/:pid/bulk', authTherapist, async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const { instance_ids } = req.body;
    if (!Array.isArray(instance_ids) || instance_ids.length === 0) {
      return res.status(400).json({ error: 'instance_ids must be a non-empty array' });
    }

    await q(
      'DELETE FROM exercises WHERE patient_id = $1 AND instance_id = ANY($2)',
      [req.params.pid, instance_ids]
    );

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Delete exercise
router.delete('/:pid/:iid', authTherapist, async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    await q(
      'DELETE FROM exercises WHERE instance_id = $1 AND patient_id = $2',
      [req.params.iid, req.params.pid]
    );

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ── Shared insert helper (used by within-patient and cross-patient copies) ────
async function insertExercise(pid, dayKey, ex, ord) {
  await q(
    `INSERT INTO exercises (
      id, patient_id, day_key, instance_id, type, name, image, description,
      equipment, sets, reps, duration, body_area, weight, rest, notes,
      rpe, img_data, img_url, link, intervals, set_overrides, sort_order, distance, speed, aerobic_equipment, img_split, img_hash
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8,
      $9, $10, $11, $12, $13, $14, $15, $16,
      $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28
    )`,
    [
      'ex_' + crypto.randomUUID().slice(0, 8),
      pid,
      dayKey,
      'i_' + crypto.randomUUID().slice(0, 8),
      ex.type,
      ex.name,
      ex.image        || '',
      ex.description  || '',
      ex.equipment    || '',
      ex.sets         || '',
      ex.reps         || '',
      ex.duration     || '',
      ex.body_area    || '',
      ex.weight       || '',
      ex.rest         || '',
      ex.notes        || '',
      (ex.rpe != null && ex.rpe !== '') ? Number(ex.rpe) : 5,
      ex.img_data           || null,
      ex.img_url            || null,
      ex.link               || null,
      ex.intervals          || '[]',
      ex.set_overrides      || null,
      ord,
      ex.distance           || '',
      ex.speed              || '',
      ex.aerobic_equipment  || null,
      !!ex.img_split,
      ex.img_hash || null,
    ]
  );
}

async function maxOrdForDay(pid, dayKey) {
  const r = await q(
    'SELECT MAX(sort_order) AS m FROM exercises WHERE patient_id=$1 AND day_key=$2',
    [pid, dayKey]
  );
  return ((r.rows[0] && r.rows[0].m) || 0) + 1;
}

// Copy chosen exercises (from one day) to a day of this patient or another patient
router.post('/:pid/copy-selected', authTherapist, atomic(async (req, res, next) => {
  try {
    const srcOk = await canAccessTherapist(req.user.id, req.params.pid);
    if (!srcOk) return res.status(403).json({ error: 'Forbidden' });

    const { instance_ids, dst_day_key, mode } = req.body;
    const dstPid = req.body.dst_pid || req.params.pid;
    if (!Array.isArray(instance_ids) || instance_ids.length === 0 || instance_ids.length > 100)
      return res.status(400).json({ error: 'Choose at least one exercise' });
    if (dst_day_key == null || !Number.isInteger(Number(dst_day_key)))
      return res.status(400).json({ error: 'dst_day_key required' });
    const dstKey = Number(dst_day_key);

    if (dstPid !== req.params.pid) {
      const dstOk = await canAccessTherapist(req.user.id, dstPid);
      if (!dstOk) return res.status(403).json({ error: 'Forbidden' });
    }

    const { rows } = await q(
      'SELECT * FROM exercises WHERE patient_id = $1 AND instance_id = ANY($2) ORDER BY day_key, sort_order',
      [req.params.pid, instance_ids]
    );
    if (!rows.length) return res.status(404).json({ error: 'Exercises not found' });

    if (dstPid === req.params.pid && rows.some(r => r.day_key === dstKey))
      return res.status(400).json({ error: 'Pick another day to copy to' });

    if (mode === 'replace') {
      await q('DELETE FROM exercises WHERE patient_id = $1 AND day_key = $2', [dstPid, dstKey]);
    }

    let ord = await maxOrdForDay(dstPid, dstKey);
    for (const ex of rows) await insertExercise(dstPid, dstKey, ex, ord++);

    res.json({ copied: rows.length });
  } catch (err) {
    next(err);
  }
}));

// Copy week
router.post('/:pid/copy', authTherapist, atomic(async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const { src_week_offset, dst_week_offset, mode } = req.body;
    if (src_week_offset == null || dst_week_offset == null)
      return res.status(400).json({ error: 'src_week_offset and dst_week_offset required' });
    if (Number(src_week_offset) === Number(dst_week_offset))
      return res.status(400).json({ error: 'Pick a different week to copy to' });
    let copied = 0;

    for (let dow = 0; dow < 7; dow++) {
      const srcKey = src_week_offset * 7 + dow;
      const dstKey = dst_week_offset * 7 + dow;

      const srcExs = await q(
        `SELECT * FROM exercises
         WHERE patient_id = $1 AND day_key = $2
         ORDER BY sort_order`,
        [req.params.pid, srcKey]
      );

      if (!srcExs.rows.length) continue;

      // Replace: clear this target day first, so copying twice doesn't double the exercises
      if (mode === 'replace') {
        await q('DELETE FROM exercises WHERE patient_id = $1 AND day_key = $2', [req.params.pid, dstKey]);
      }

      const maxOrd = await q(
        'SELECT MAX(sort_order) AS m FROM exercises WHERE patient_id = $1 AND day_key = $2',
        [req.params.pid, dstKey]
      );

      let ord = ((maxOrd.rows[0] && maxOrd.rows[0].m) || 0) + 1;

      for (const ex of srcExs.rows) {
        const newId = 'ex_' + crypto.randomUUID().slice(0, 8);
        const newIid = 'i_' + crypto.randomUUID().slice(0, 8);

        await q(
          `INSERT INTO exercises (
            id, patient_id, day_key, instance_id, type, name, image, description,
            equipment, sets, reps, duration, body_area, weight, rest, notes,
            rpe, img_data, img_url, link, intervals, set_overrides, sort_order, distance, speed, aerobic_equipment, img_split, img_hash
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8,
            $9, $10, $11, $12, $13, $14, $15, $16,
            $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28
          )`,
          [
            newId,
            req.params.pid,
            dstKey,
            newIid,
            ex.type,
            ex.name,
            ex.image || '',
            ex.description || '',
            ex.equipment || '',
            ex.sets || '',
            ex.reps || '',
            ex.duration || '',
            ex.body_area || '',
            ex.weight || '',
            ex.rest || '',
            ex.notes || '',
            null,
            ex.img_data || null,
            ex.img_url || null,
            ex.link || null,
            ex.intervals || '[]',
            ex.set_overrides || null,
            ord++,
            ex.distance || '',
            ex.speed || '',
            ex.aerobic_equipment || null,
            !!ex.img_split,
            ex.img_hash || null,
          ]
        );
      }

      // Copy day plan for this day
      await copyDayPlan(req.params.pid, srcKey, req.params.pid, dstKey);

      copied++;
    }

    res.json({ copied });
  } catch (err) {
    next(err);
  }
}));

// Copy single exercise to a target day
router.post('/:pid/copy-exercise', authTherapist, atomic(async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const { instance_id, dst_day_key, mode } = req.body;

    const exResult = await q(
      'SELECT * FROM exercises WHERE instance_id = $1 AND patient_id = $2',
      [instance_id, req.params.pid]
    );

    const ex = exResult.rows[0];
    if (!ex) return res.status(404).json({ error: 'Exercise not found' });

    if (mode === 'replace') {
      await q(
        'DELETE FROM exercises WHERE patient_id = $1 AND day_key = $2',
        [req.params.pid, dst_day_key]
      );
    }

    const maxOrd = await q(
      'SELECT MAX(sort_order) AS m FROM exercises WHERE patient_id = $1 AND day_key = $2',
      [req.params.pid, dst_day_key]
    );

    const ord = ((maxOrd.rows[0] && maxOrd.rows[0].m) || 0) + 1;

    const newId = 'ex_' + crypto.randomUUID().slice(0, 8);
    const newIid = 'i_' + crypto.randomUUID().slice(0, 8);

    await q(
      `INSERT INTO exercises (
        id, patient_id, day_key, instance_id, type, name, image, description,
        equipment, sets, reps, duration, body_area, weight, rest, notes,
        rpe, img_data, img_url, link, intervals, set_overrides, sort_order, distance, speed, aerobic_equipment, img_split, img_hash
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28
      )`,
      [
        newId,
        req.params.pid,
        dst_day_key,
        newIid,
        ex.type,
        ex.name,
        ex.image || '',
        ex.description || '',
        ex.equipment || '',
        ex.sets || '',
        ex.reps || '',
        ex.duration || '',
        ex.body_area || '',
        ex.weight || '',
        ex.rest || '',
        ex.notes || '',
        (ex.rpe != null && ex.rpe !== '') ? Number(ex.rpe) : 5,
        ex.img_data || null,
        ex.img_url || null,
        ex.link || null,
        ex.intervals || '[]',
        ex.set_overrides || null,
        ord,
        ex.distance || '',
        ex.speed || '',
        ex.aerobic_equipment || null,
        !!ex.img_split,
        ex.img_hash || null,
      ]
    );

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}));

// Copy all exercises from one day to another
router.post('/:pid/copy-day', authTherapist, atomic(async (req, res, next) => {
  try {
    const allowed = await canAccessTherapist(req.user.id, req.params.pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const { src_day_key, dst_day_key, mode } = req.body;

    const srcExs = await q(
      `SELECT * FROM exercises
       WHERE patient_id = $1 AND day_key = $2
       ORDER BY sort_order, created_at`,
      [req.params.pid, src_day_key]
    );

    if (mode === 'replace') {
      await q(
        'DELETE FROM exercises WHERE patient_id = $1 AND day_key = $2',
        [req.params.pid, dst_day_key]
      );
    }

    const maxOrd = await q(
      'SELECT MAX(sort_order) AS m FROM exercises WHERE patient_id = $1 AND day_key = $2',
      [req.params.pid, dst_day_key]
    );

    let ord = ((maxOrd.rows[0] && maxOrd.rows[0].m) || 0) + 1;

    for (const ex of srcExs.rows) {
      await q(
        `INSERT INTO exercises (
          id, patient_id, day_key, instance_id, type, name, image, description,
          equipment, sets, reps, duration, body_area, weight, rest, notes,
          rpe, img_data, img_url, link, intervals, set_overrides, sort_order, distance, speed, aerobic_equipment, img_split, img_hash
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14, $15, $16,
          $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28
        )`,
        [
          'ex_' + crypto.randomUUID().slice(0, 8),
          req.params.pid,
          dst_day_key,
          'i_' + crypto.randomUUID().slice(0, 8),
          ex.type,
          ex.name,
          ex.image || '',
          ex.description || '',
          ex.equipment || '',
          ex.sets || '',
          ex.reps || '',
          ex.duration || '',
          ex.body_area || '',
          ex.weight || '',
          ex.rest || '',
          ex.notes || '',
          (ex.rpe != null && ex.rpe !== '') ? Number(ex.rpe) : 5,
          ex.img_data || null,
          ex.img_url || null,
          ex.link || null,
          ex.intervals || '[]',
          ex.set_overrides || null,
          ord++,
          ex.distance || '',
          ex.speed || '',
          ex.aerobic_equipment || null,
          !!ex.img_split,
          ex.img_hash || null,
        ]
      );
    }

    // Copy day plan (planned_rpe)
    await copyDayPlan(req.params.pid, src_day_key, req.params.pid, dst_day_key);

    res.json({ copied: srcExs.rows.length });
  } catch (err) {
    next(err);
  }
}));

// ── Cross-patient copy routes ─────────────────────────────────────────────────
//
// These endpoints copy plan data (exercises only — no reports, check-ins, or
// patient-generated data) from one patient to another.
//
// Security: the authenticated therapist must own BOTH the source AND target
// patient.  Any mismatch returns 403.

// Copy a single exercise to a different patient's day
router.post('/:src_pid/cross-copy-exercise', authTherapist, atomic(async (req, res, next) => {
  try {
    const srcOk = await canAccessTherapist(req.user.id, req.params.src_pid);
    if (!srcOk) return res.status(403).json({ error: 'Forbidden' });

    const { instance_id, dst_pid, dst_day_key, mode } = req.body;
    if (!dst_pid || dst_day_key == null) return res.status(400).json({ error: 'dst_pid and dst_day_key required' });

    const dstOk = await canAccessTherapist(req.user.id, dst_pid);
    if (!dstOk) return res.status(403).json({ error: 'Forbidden' });

    const { rows } = await q(
      'SELECT * FROM exercises WHERE instance_id=$1 AND patient_id=$2',
      [instance_id, req.params.src_pid]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Exercise not found' });

    if (mode === 'replace') {
      await q('DELETE FROM exercises WHERE patient_id=$1 AND day_key=$2', [dst_pid, dst_day_key]);
    }

    const ord = await maxOrdForDay(dst_pid, dst_day_key);
    await insertExercise(dst_pid, dst_day_key, rows[0], ord);

    res.json({ ok: true });
  } catch (err) { next(err); }
}));

// Copy all exercises from one patient-day to a different patient's day
router.post('/:src_pid/cross-copy-day', authTherapist, atomic(async (req, res, next) => {
  try {
    const srcOk = await canAccessTherapist(req.user.id, req.params.src_pid);
    if (!srcOk) return res.status(403).json({ error: 'Forbidden' });

    const { src_day_key, dst_pid, dst_day_key, mode } = req.body;
    if (!dst_pid || src_day_key == null || dst_day_key == null)
      return res.status(400).json({ error: 'src_day_key, dst_pid, and dst_day_key required' });

    const dstOk = await canAccessTherapist(req.user.id, dst_pid);
    if (!dstOk) return res.status(403).json({ error: 'Forbidden' });

    const { rows } = await q(
      'SELECT * FROM exercises WHERE patient_id=$1 AND day_key=$2 ORDER BY sort_order, created_at',
      [req.params.src_pid, src_day_key]
    );

    if (mode === 'replace') {
      await q('DELETE FROM exercises WHERE patient_id=$1 AND day_key=$2', [dst_pid, dst_day_key]);
    }

    let ord = await maxOrdForDay(dst_pid, dst_day_key);
    for (const ex of rows) {
      await insertExercise(dst_pid, dst_day_key, ex, ord++);
    }

    // Copy day plan (planned_rpe)
    await copyDayPlan(req.params.src_pid, src_day_key, dst_pid, dst_day_key);

    res.json({ copied: rows.length });
  } catch (err) { next(err); }
}));

// Copy a full week from one patient to a different patient's week
router.post('/:src_pid/cross-copy-week', authTherapist, atomic(async (req, res, next) => {
  try {
    const srcOk = await canAccessTherapist(req.user.id, req.params.src_pid);
    if (!srcOk) return res.status(403).json({ error: 'Forbidden' });

    const { src_week_offset, dst_pid, dst_week_offset, mode } = req.body;
    if (!dst_pid || src_week_offset == null || dst_week_offset == null)
      return res.status(400).json({ error: 'src_week_offset, dst_pid, and dst_week_offset required' });

    const dstOk = await canAccessTherapist(req.user.id, dst_pid);
    if (!dstOk) return res.status(403).json({ error: 'Forbidden' });

    let copied = 0;
    for (let dow = 0; dow < 7; dow++) {
      const srcKey = src_week_offset * 7 + dow;
      const dstKey = dst_week_offset * 7 + dow;

      const { rows } = await q(
        'SELECT * FROM exercises WHERE patient_id=$1 AND day_key=$2 ORDER BY sort_order',
        [req.params.src_pid, srcKey]
      );

      if (!rows.length) {
        // Still copy day plan even if no exercises
        await copyDayPlan(req.params.src_pid, srcKey, dst_pid, dstKey);
        continue;
      }

      if (mode === 'replace') {
        await q('DELETE FROM exercises WHERE patient_id=$1 AND day_key=$2', [dst_pid, dstKey]);
      }

      let ord = await maxOrdForDay(dst_pid, dstKey);
      for (const ex of rows) {
        await insertExercise(dst_pid, dstKey, ex, ord++);
      }

      // Copy day plan (planned_rpe)
      await copyDayPlan(req.params.src_pid, srcKey, dst_pid, dstKey);

      copied++;
    }

    res.json({ copied });
  } catch (err) { next(err); }
}));

// ── Apply the patient's numbers to the plan ──────────────────────────────────
// The patient changed sets / reps / weight on one day. The therapist taps "Apply to plan":
// the same exercise on every later day already in the plan takes the patient's numbers.
// The day the patient reported stays as it was (it is the record of what was planned),
// and the change is marked as seen.
router.post('/:pid/:iid/apply-patient', authTherapist, atomic(async (req, res, next) => {
  try {
    const { pid, iid } = req.params;
    const allowed = await canAccessTherapist(req.user.id, pid);
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });

    const dayKey = Number(req.body && req.body.day_key);
    if (!Number.isInteger(dayKey)) return res.status(400).json({ error: 'day_key required' });

    const exQ = await q(
      'SELECT * FROM exercises WHERE patient_id = $1 AND instance_id = $2 AND day_key = $3 LIMIT 1',
      [pid, iid, dayKey]);
    const ex = exQ.rows[0];
    if (!ex) return res.status(404).json({ error: 'Exercise not found' });

    const repQ = await q(
      'SELECT session_data, acked_changes FROM reports WHERE patient_id = $1 AND day_key = $2 LIMIT 1',
      [pid, dayKey]);
    const rep = repQ.rows[0];
    let entry = null;
    try { entry = rep && rep.session_data ? JSON.parse(rep.session_data)[iid] : null; } catch { entry = null; }
    if (!entry) return res.status(400).json({ error: 'The patient did not report this exercise' });

    const blank = v => v == null || String(v).trim() === '';
    const fields = {};
    if (Array.isArray(entry.set_data) && entry.set_data.length > 0) {
      let planned = [];
      try { planned = ex.set_overrides ? JSON.parse(ex.set_overrides) : []; } catch { planned = []; }
      const sets = entry.set_data
        .map((s, i) => {
          if (s.removed) return null;
          const p = planned[i] || {};
          return {
            ...p,
            reps: blank(s.reps) ? (p.reps == null ? '' : p.reps) : String(s.reps),
            weight: blank(s.weight) ? (p.weight == null ? '' : p.weight) : String(s.weight),
          };
        })
        .filter(Boolean);
      if (sets.length === 0) return res.status(400).json({ error: 'No sets to apply' });
      fields.set_overrides = JSON.stringify(sets);
      fields.sets = String(sets.length);
    } else {
      ['sets', 'reps', 'weight'].forEach(k => { if (!blank(entry[k])) fields[k] = String(entry[k]).trim(); });
    }
    const cols = Object.keys(fields);
    if (cols.length === 0) return res.status(400).json({ error: 'Nothing to apply' });

    // Column names come only from the fixed list above, never from the request.
    const assign = cols.map((c, i) => c + ' = $' + (i + 1)).join(', ');
    const n = cols.length;
    const upd = await q(
      'UPDATE exercises SET ' + assign +
      ' WHERE patient_id = $' + (n + 1) + ' AND type = $' + (n + 2) +
      ' AND lower(trim(name)) = lower(trim($' + (n + 3) + ')) AND day_key > $' + (n + 4) +
      ' RETURNING day_key',
      [...cols.map(c => fields[c]), pid, ex.type, ex.name, dayKey]);

    // Mark the change as seen on the reported day
    let acked = {};
    try { acked = rep.acked_changes ? JSON.parse(rep.acked_changes) : {}; } catch { acked = {}; }
    acked[iid] = new Date().toISOString();
    await q('UPDATE reports SET acked_changes = $1 WHERE patient_id = $2 AND day_key = $3',
      [JSON.stringify(acked), pid, dayKey]);

    res.json({
      ok: true,
      updated: upd.rowCount,
      day_keys: [...new Set(upd.rows.map(r => r.day_key))].sort((a, b) => a - b),
      applied: fields,
      acked_changes: acked,
    });
  } catch (err) {
    next(err);
  }
}));

module.exports = router;
