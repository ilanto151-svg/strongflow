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

module.exports = router;
