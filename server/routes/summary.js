// GET /api/summary/week?key=<SUMMARY_KEY>&days=7
// Read-only weekly patient summary for Claude. Nothing about patients is
// written to the log, and nothing in the database changes.
//
// The key:
// - lives only in the Railway variable SUMMARY_KEY (test and production separate);
//   with no key set, the route answers 404 as if it did not exist;
// - works ONCE per server start, and only in the first 60 minutes after the start.
//   Claude sets a fresh random key (the server restarts with it), asks once, then
//   sets another random key without a restart, so a used key never works again.
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const { buildWeeklySummary } = require('../services/weeklySummary');

const STARTED_AT = Date.now();
const KEY_WINDOW_MS = 60 * 60 * 1000;
const MIN_KEY_LENGTH = 32;
let keySpent = false;

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests.' },
  handler: (req, res, next, options) => {
    console.warn('[summary] rate limit');
    res.status(options.statusCode).json(options.message);
  },
});

function sha(v) {
  return crypto.createHash('sha256').update(String(v)).digest();
}

function keyMatches(given) {
  const real = process.env.SUMMARY_KEY || '';
  if (real.length < MIN_KEY_LENGTH || !given) return false;
  return crypto.timingSafeEqual(sha(given), sha(real));
}

router.get('/week', limiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const real = process.env.SUMMARY_KEY || '';
  if (real.length < MIN_KEY_LENGTH) return res.status(404).json({ error: 'Not found' });

  const given = req.get('x-summary-key') || req.query.key;
  if (!keyMatches(given)) return res.status(401).json({ error: 'Invalid key' });
  if (keySpent) return res.status(401).json({ error: 'Key already used' });
  if (Date.now() - STARTED_AT > KEY_WINDOW_MS) return res.status(401).json({ error: 'Key expired' });

  keySpent = true; // one use, even if building the summary fails
  try {
    const summary = await buildWeeklySummary({ days: req.query.days });
    console.log(`[summary] sent (${summary.patients.length} patients)`);
    res.json(summary);
  } catch (err) {
    console.error('[summary] failed:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
