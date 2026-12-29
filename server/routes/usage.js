// POST /api/usage — the patient app sends how it is used (client/src/utils/usage.js).
// Only fixed action names and detail words are kept; anything else is dropped.
// Nothing about the records is written to the server log.
const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { pool } = require('../pg');
const { authPatient } = require('../middleware/auth');

// action -> allowed detail words (null = no detail)
const ACTIONS = {
  app_open:        ['installed', 'browser', 'push'],
  app_show:        null,
  app_hide:        null,           // with secs = time the app was on screen
  notif_state:     ['granted', 'denied', 'default'],
  tab:             ['today', 'plan', 'progress'],
  plan_mode:       ['week', 'month'],
  day_pick:        null,
  exercise_done:   null,
  exercise_undone: null,
  timer_start:     ['single', 'sets'],
  timer_next:      null,
  timer_done:      null,
  timer_stop:      null,
  voice:           ['on', 'off'],
  finish_open:     ['workout', 'checkin'],
  finish_close:    null,
  finish_sent:     ['workout', 'checkin'],
  finish_failed:   null,
  install_hint:    ['not_now', 'install_tap', 'installed'],
  notif_prompt:    ['granted', 'denied', 'default', 'not_now'],
  push_tap:        null,
  plan_banner_ok:  null,
  offline_view:    null,
};

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests.' },
});

const DAY = 24 * 60 * 60 * 1000;
const MAX_SECS = 2 * 60 * 60; // one stretch on screen counts at most 2 hours

function clean(e, now) {
  if (!e || typeof e !== 'object') return null;
  const action = String(e.a || '');
  if (!Object.prototype.hasOwnProperty.call(ACTIONS, action)) return null;
  const allowed = ACTIONS[action];
  let detail = null;
  if (allowed) {
    if (!allowed.includes(e.d)) return null; // unknown detail word: drop the record
    detail = e.d;
  }
  let secs = null;
  if (action === 'app_hide' && Number.isFinite(Number(e.s))) {
    secs = Math.min(Math.max(Math.round(Number(e.s)), 0), MAX_SECS);
  }
  const t = new Date(e.t).getTime();
  if (!Number.isFinite(t) || t < now - 14 * DAY) return null; // no time, or too old to trust
  const at = new Date(Math.min(t, now));                      // a phone clock ahead counts as now
  const clientId = /^[A-Za-z0-9-]{8,40}$/.test(String(e.i || '')) ? String(e.i) : null;
  return { action, detail, secs, at, clientId };
}

router.post('/', limiter, authPatient, async (req, res) => {
  const list = Array.isArray(req.body && req.body.events) ? req.body.events.slice(0, 50) : null;
  if (!list) return res.status(400).json({ error: 'events required' });
  const now = Date.now();
  const rows = list.map(e => clean(e, now)).filter(Boolean);
  if (!rows.length) return res.json({ ok: true, saved: 0 });

  // One INSERT for the batch: ($1,$2,$3,$4,$5), ($6,...)
  const params = [];
  const values = rows.map((r, i) => {
    params.push(req.user.id, r.at, r.action, r.detail, r.secs, r.clientId);
    const n = i * 6;
    return '(' + [1, 2, 3, 4, 5, 6].map(k => '$' + (n + k)).join(', ') + ')';
  });
  try {
    await pool.query(
      'INSERT INTO usage_events (patient_id, at, action, detail, secs, client_id) VALUES ' + values.join(', ') +
        ' ON CONFLICT (patient_id, client_id) DO NOTHING',
      params
    );
    res.json({ ok: true, saved: rows.length });
  } catch (err) {
    console.error('[usage] save failed:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
