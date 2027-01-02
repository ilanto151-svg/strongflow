// server/routes/therapist.js
const router = require('express').Router();
const { pool } = require('../pg');
const { authTherapist } = require('../middleware/auth');

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

router.get('/me', authTherapist, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT id, name, email FROM therapists WHERE id = $1 LIMIT 1',
    [req.user.id]
  );

  if (!rows.length) {
    return res.status(404).json({ error: 'Therapist not found' });
  }

  res.json(rows[0]);
}));

router.put('/name', authTherapist, asyncHandler(async (req, res) => {
  const { name } = req.body;

  if (!name) {
    return res.status(400).json({ error: 'name required' });
  }

  await pool.query(
    'UPDATE therapists SET name = $1 WHERE id = $2',
    [name, req.user.id]
  );

  res.json({ ok: true, name });
}));

// GET /therapist/insights?from=YYYY-MM-DD&to=YYYY-MM-DD
// Usage and training summary of this therapist's own patients for the Insights screen.
// Read only. At most 400 days.
router.get('/insights', authTherapist, asyncHandler(async (req, res) => {
  const { buildSummary, dateToKey } = require('../services/weeklySummary');
  const fromKey = dateToKey(req.query.from);
  const toKey = dateToKey(req.query.to);
  if (fromKey == null || toKey == null || toKey < fromKey || toKey - fromKey > 400) {
    return res.status(400).json({ error: 'from and to dates required (at most 400 days)' });
  }
  const summary = await buildSummary({
    fromKey, toKey, therapistId: req.user.id, withInactive: true, detail: true,
  });
  res.set('Cache-Control', 'no-store');
  res.json(summary);
}));

// GET /therapist/week?week_key=<day_key of that Sunday>
// For the small weekly ring next to each patient: days with a plan that week,
// and how many of them the patient sent something for. "Not feeling well" does not change
// the count: a day with a finished workout counts, a day without one is not done. Read only.
router.get('/week', authTherapist, asyncHandler(async (req, res) => {
  const start = Number(req.query.week_key);
  if (!Number.isInteger(start)) return res.status(400).json({ error: 'week_key required' });
  const { rows } = await pool.query(
    `SELECT e.patient_id,
            COUNT(DISTINCT e.day_key)::int AS planned,
            COUNT(DISTINCT CASE WHEN r.id IS NOT NULL AND (
                r.fatigue IS NOT NULL OR r.pain IS NOT NULL OR r.wellbeing IS NOT NULL
                OR COALESCE(r.notes, '') <> ''
                OR COALESCE(r.session_rpe, '{}') NOT IN ('{}', 'null', '')
                OR COALESCE(r.session_data, '{}') NOT IN ('{}', 'null', '')
              ) THEN e.day_key END)::int AS done
       FROM exercises e
       JOIN patients p ON p.id = e.patient_id AND p.therapist_id = $1
       LEFT JOIN reports r ON r.patient_id = e.patient_id AND r.day_key = e.day_key
      WHERE e.day_key BETWEEN $2 AND $2 + 6
      GROUP BY e.patient_id`,
    [req.user.id, start]
  );
  res.set('Cache-Control', 'no-store');
  res.json(Object.fromEntries(rows.map(r => [r.patient_id, { planned: r.planned, done: r.done }])));
}));

// GET /therapist/unseen
// Patients with a report sent since the therapist last opened them: { [patient_id]: true }.
router.get('/unseen', authTherapist, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT DISTINCT p.id
       FROM patients p
       JOIN reports r ON r.patient_id = p.id
      WHERE p.therapist_id = $1
        AND r.created_at > COALESCE(p.reports_seen_at, 'epoch'::timestamp)
        AND (r.fatigue IS NOT NULL OR r.pain IS NOT NULL OR r.wellbeing IS NOT NULL
             OR COALESCE(r.notes, '') <> '' OR COALESCE(r.unwell, FALSE)
             OR COALESCE(r.session_rpe, '{}') NOT IN ('{}', 'null', '')
             OR COALESCE(r.session_data, '{}') NOT IN ('{}', 'null', ''))`,
    [req.user.id]
  );
  res.set('Cache-Control', 'no-store');
  res.json(Object.fromEntries(rows.map(r => [r.id, true])));
}));

// POST /therapist/patients/:pid/seen — the therapist opened this patient: the dot goes away
router.post('/patients/:pid/seen', authTherapist, asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query(
    'UPDATE patients SET reports_seen_at = CURRENT_TIMESTAMP WHERE id = $1 AND therapist_id = $2',
    [req.params.pid, req.user.id]
  );
  if (!rowCount) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true });
}));

module.exports = router;
