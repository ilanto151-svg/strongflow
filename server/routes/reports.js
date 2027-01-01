// server/routes/reports.js
const router = require('express').Router();
const { pool } = require('../pg');
const { canAccessPatient: canAccess } = require('../services/access');
const { authAny } = require('../middleware/auth');
const { alertTherapistIfNeeded } = require('../services/reportAlert');


function parseReport(r) {
  return {
    id: r.id,
    day_key: r.day_key,
    fatigue: r.fatigue,
    pain: r.pain,
    wellbeing: r.wellbeing,
    notes: r.notes,
    unwell: !!r.unwell,
    session_rpe:    r.session_rpe    ? JSON.parse(r.session_rpe)    : {},
    session_data:   r.session_data   ? JSON.parse(r.session_data)   : {},
    acked_changes:  r.acked_changes  ? JSON.parse(r.acked_changes)  : {},
    planned_rpe:    r.planned_rpe ?? null,
    planned_rpe_types: (() => { try { return r.planned_rpe_types ? JSON.parse(r.planned_rpe_types) : {}; } catch { return {}; } })(),
    submitted_at:   r.created_at || null,
  };
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

// GET /reports/:pid
// LEFT JOIN day_plans so each report includes the therapist's planned_rpe for that day.
router.get(
  '/:pid',
  authAny,
  asyncHandler(async (req, res) => {
    if (!(await canAccess(req.user, req.params.pid))) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const { rows } = await pool.query(
      `SELECT r.*, dp.planned_rpe, dp.planned_rpe_types
       FROM reports r
       LEFT JOIN day_plans dp
         ON dp.patient_id = r.patient_id AND dp.day_key = r.day_key
       WHERE r.patient_id = $1
       ORDER BY r.day_key`,
      [req.params.pid]
    );

    res.json(rows.map(parseReport));
  })
);

// POST /reports/:pid
router.post(
  '/:pid',
  authAny,
  asyncHandler(async (req, res) => {
    if (!(await canAccess(req.user, req.params.pid))) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const pid = req.params.pid;
    const { day_key, fatigue, pain, wellbeing, notes, session_rpe, session_data } = req.body;
    const unwell = req.body.unwell === undefined ? undefined : req.body.unwell === true;

    const existingResult = await pool.query(
      'SELECT * FROM reports WHERE patient_id = $1 AND day_key = $2 LIMIT 1',
      [pid, day_key]
    );

    if (existingResult.rows.length > 0) {
      const existing = existingResult.rows[0];

      const nextFatigue    = fatigue      !== undefined ? fatigue      : existing.fatigue;
      const nextPain       = pain         !== undefined ? pain         : existing.pain;
      const nextWellbeing  = wellbeing    !== undefined ? wellbeing    : existing.wellbeing;
      const nextNotes      = notes        !== undefined ? notes        : existing.notes;
      const nextSessionRpe =
        session_rpe  !== undefined ? JSON.stringify(session_rpe)  : existing.session_rpe;
      const nextSessionData =
        session_data !== undefined ? JSON.stringify(session_data) : existing.session_data;
      const nextUnwell = unwell !== undefined ? unwell : !!existing.unwell;

      await pool.query(
        `UPDATE reports
         SET fatigue      = $1,
             pain         = $2,
             wellbeing    = $3,
             notes        = $4,
             session_rpe  = $5,
             session_data = $6,
             unwell       = $9,
             created_at   = CURRENT_TIMESTAMP
         WHERE patient_id = $7 AND day_key = $8`,
        [
          nextFatigue,
          nextPain,
          nextWellbeing,
          nextNotes,
          nextSessionRpe,
          nextSessionData,
          pid,
          day_key,
          nextUnwell,
        ]
      );
    } else {
      await pool.query(
        `INSERT INTO reports
         (patient_id, day_key, fatigue, pain, wellbeing, notes, session_rpe, session_data, unwell, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)`,
        [
          pid,
          day_key,
          fatigue ?? null,
          pain ?? null,
          wellbeing ?? null,
          notes ?? '',
          session_rpe  !== undefined ? JSON.stringify(session_rpe)  : null,
          session_data !== undefined ? JSON.stringify(session_data) : null,
          unwell === true,
        ]
      );
    }

    // Undo of "Not feeling well today": marking it again later sends a new alert.
    if (unwell === false) {
      await pool.query(
        `UPDATE reports SET alerts_sent = (
           SELECT COALESCE(json_agg(x), '[]'::json)::text FROM json_array_elements_text(COALESCE(alerts_sent, '[]')::json) x WHERE x <> 'unwell')
         WHERE patient_id = $1 AND day_key = $2 AND alerts_sent IS NOT NULL`,
        [pid, day_key]
      );
    }

    // A patient's own report with high pain / fatigue / effort: a short push to the therapist.
    // Not awaited, so the patient's save never waits for the push.
    if (req.user.role === 'patient') alertTherapistIfNeeded(pid, day_key);

    res.json({ ok: true });
  })
);

// POST /reports/:pid/ack — therapist acknowledges patient changes for one exercise on a day
router.post(
  '/:pid/ack',
  authAny,
  asyncHandler(async (req, res) => {
    if (!(await canAccess(req.user, req.params.pid))) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const { day_key, instance_id } = req.body;
    if (!day_key || !instance_id) return res.status(400).json({ error: 'day_key and instance_id required' });

    const { rows } = await pool.query(
      'SELECT acked_changes FROM reports WHERE patient_id=$1 AND day_key=$2 LIMIT 1',
      [req.params.pid, day_key]
    );

    const existing = rows[0]?.acked_changes ? JSON.parse(rows[0].acked_changes) : {};
    const next = { ...existing, [instance_id]: new Date().toISOString() };

    await pool.query(
      `UPDATE reports SET acked_changes=$1 WHERE patient_id=$2 AND day_key=$3`,
      [JSON.stringify(next), req.params.pid, day_key]
    );

    res.json({ ok: true, acked_changes: next });
  })
);

module.exports = router;
