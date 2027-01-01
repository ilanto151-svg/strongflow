// server/routes/push.js
const router = require('express').Router();
const { pool } = require('../pg');
const { authTherapist, authPatient, authAny } = require('../middleware/auth');
const push = require('../services/push');

const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const patientIdOf = req => req.user.patientId || req.user.id;

// Public key the phone needs to subscribe (null when push is off).
router.get('/public-key', authAny, (req, res) => {
  res.json({ key: push.enabled ? push.PUBLIC_KEY : null });
});

// ── Patient ────────────────────────────────────────────────────────────────

// Save this phone's subscription for the logged-in patient, or the therapist's own phone.
router.post('/subscribe', authAny, ah(async (req, res) => {
  const sub = req.body?.subscription;
  if (!sub || typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://') || !sub.keys?.p256dh || !sub.keys?.auth) {
    return res.status(400).json({ error: 'Invalid subscription' });
  }
  const clean = { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } };
  if (req.user.role === 'therapist') {
    await pool.query(
      `INSERT INTO therapist_push_subscriptions (endpoint, therapist_id, subscription)
       VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET therapist_id = EXCLUDED.therapist_id, subscription = EXCLUDED.subscription`,
      [clean.endpoint, req.user.id, JSON.stringify(clean)]
    );
    return res.json({ ok: true });
  }
  await pool.query(
    `INSERT INTO push_subscriptions (endpoint, patient_id, subscription)
     VALUES ($1, $2, $3)
     ON CONFLICT (endpoint) DO UPDATE SET patient_id = EXCLUDED.patient_id, subscription = EXCLUDED.subscription`,
    [clean.endpoint, patientIdOf(req), JSON.stringify(clean)]
  );
  res.json({ ok: true });
}));

// Remove this phone's subscription (on Sign Out).
router.post('/unsubscribe', authAny, ah(async (req, res) => {
  const endpoint = req.body?.endpoint;
  if (endpoint && req.user.role === 'therapist') {
    await pool.query('DELETE FROM therapist_push_subscriptions WHERE endpoint = $1 AND therapist_id = $2', [endpoint, req.user.id]);
  } else if (endpoint) {
    await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND patient_id = $2', [endpoint, patientIdOf(req)]);
  }
  res.json({ ok: true });
}));

// Has the therapist marked the plan as updated since the patient last closed the message?
router.get('/plan-status', authPatient, ah(async (req, res) => {
  const { rows } = await pool.query('SELECT plan_updated_at, plan_seen_at FROM patients WHERE id = $1', [patientIdOf(req)]);
  const p = rows[0];
  const unseen = !!(p && p.plan_updated_at && (!p.plan_seen_at || p.plan_seen_at < p.plan_updated_at));
  res.json({ unseen, updatedAt: p?.plan_updated_at || null });
}));

router.post('/plan-seen', authPatient, ah(async (req, res) => {
  await pool.query('UPDATE patients SET plan_seen_at = NOW() WHERE id = $1', [patientIdOf(req)]);
  res.json({ ok: true });
}));

// The daily reminder time the patient picked (null = off).
router.get('/reminder', authPatient, ah(async (req, res) => {
  const { rows } = await pool.query('SELECT reminder_time FROM patients WHERE id = $1', [patientIdOf(req)]);
  res.set('Cache-Control', 'no-store');
  res.json({ time: rows[0]?.reminder_time || null });
}));

router.put('/reminder', authPatient, ah(async (req, res) => {
  const time = req.body?.time ?? null;
  if (time !== null && !/^([01]\d|2[0-3]):([0-5]\d)$/.test(time)) return res.status(400).json({ error: 'Time must be HH:MM' });
  // A new time can go out today if today's reminder has not been sent yet.
  await pool.query('UPDATE patients SET reminder_time = $1 WHERE id = $2', [time, patientIdOf(req)]);
  // A short note right away, so the patient sees that notifications reach this phone.
  if (time && push.enabled) {
    push.sendToPatient(patientIdOf(req), { title: 'StrongFlow', body: `Exercise reminder set for ${time} on days with exercises`, url: '/patient', tag: 'daily-reminder' })
      .catch(err => console.error('[daily reminder] confirm failed:', err.message));
  }
  res.json({ ok: true, time });
}));

// ── Therapist ──────────────────────────────────────────────────────────────

async function ownPatient(req) {
  const { rows } = await pool.query('SELECT id FROM patients WHERE id = $1 AND therapist_id = $2', [req.params.patientId, req.user.id]);
  return rows[0];
}

// Is this browser one of the therapist's notification phones?
router.post('/therapist/status', authTherapist, ah(async (req, res) => {
  const endpoint = req.body?.endpoint || '';
  const { rows } = await pool.query(
    'SELECT COUNT(*)::int AS n FROM therapist_push_subscriptions WHERE therapist_id = $1',
    [req.user.id]);
  const { rows: mine } = endpoint ? await pool.query(
    'SELECT 1 FROM therapist_push_subscriptions WHERE therapist_id = $1 AND endpoint = $2',
    [req.user.id, endpoint]) : { rows: [] };
  res.json({ pushEnabled: push.enabled, devices: rows[0].n, thisDevice: mine.length > 0 });
}));

// How many of this patient's phones have notifications on.
router.get('/status/:patientId', authTherapist, ah(async (req, res) => {
  if (!(await ownPatient(req))) return res.status(404).json({ error: 'Not found' });
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM push_subscriptions WHERE patient_id = $1', [req.params.patientId]);
  res.json({ pushEnabled: push.enabled, devices: rows[0].n });
}));

// The button: mark the plan as updated and notify the patient's phones. Nothing is sent without this call.
router.post('/notify/:patientId', authTherapist, ah(async (req, res) => {
  if (!(await ownPatient(req))) return res.status(404).json({ error: 'Not found' });
  await pool.query('UPDATE patients SET plan_updated_at = NOW() WHERE id = $1', [req.params.patientId]);
  const result = push.enabled ? await push.sendToPatient(req.params.patientId, push.PLAN_UPDATED) : { devices: 0, sent: 0 };
  console.log(`[push] plan-updated for patient ${req.params.patientId}: sent ${result.sent}/${result.devices}`);
  res.json({ pushEnabled: push.enabled, ...result });
}));

module.exports = router;
