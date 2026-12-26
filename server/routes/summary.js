// POST or GET /api/summary/log?days=7&run=<id>
// (GET too, so Claude can call it with a plain web fetch.)
// Asks the server to write the weekly patient summary to its own log.
// The answer holds no patient data at all, only { ok, run }: the summary can be
// read only in the Railway logs, which only the account owner can open.
// Nothing in the database is changed.
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const { logWeeklySummary } = require('../services/weeklySummary');

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 6,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Try again in a few minutes.' },
});

let lastRunAt = 0;
const COOLDOWN_MS = 20 * 1000;

async function handleLog(req, res) {
  const now = Date.now();
  if (now - lastRunAt < COOLDOWN_MS) {
    return res.status(429).json({ error: 'Please wait a few seconds and try again.' });
  }
  lastRunAt = now;

  const asked = String(req.query.run || '');
  const run = /^[A-Za-z0-9-]{4,40}$/.test(asked) ? asked : crypto.randomBytes(6).toString('hex');
  const days = req.query.days;

  try {
    await logWeeklySummary({ days, run });
    res.json({ ok: true, run });
  } catch (err) {
    console.error('[summary] failed:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
}

router.post('/log', limiter, handleLog);
router.get('/log', limiter, handleLog);

module.exports = router;
