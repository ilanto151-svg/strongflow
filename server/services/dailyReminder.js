// A short daily push to a patient, at the time the patient picked in the app.
// Sent only on a day with a plan that the patient has not sent yet (and not marked
// "Not feeling well today"), once a day, and only in the hour after the chosen time,
// so a server restart late in the day never sends a morning reminder in the evening.
const { pool } = require('../pg');
const push = require('./push');
const { todayKey } = require('./weeklySummary');

const TZ = 'Asia/Jerusalem';
const LATE_LIMIT_MIN = 60;

// The text is generic on purpose: no exercise or health details leave the server.
const REMINDER = {
  title: 'Time for your exercises',
  body: "Today's workout is waiting for you in StrongFlow",
  url: '/patient',
  tag: 'daily-reminder',
};

function israelMinutes(now) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now);
  const h = Number(parts.find(p => p.type === 'hour').value);
  const m = Number(parts.find(p => p.type === 'minute').value);
  return h * 60 + m;
}

function toMinutes(hhmm) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

async function sendDueReminders(now = new Date()) {
  if (!push.enabled) return { sent: 0 };
  const day = todayKey(now);
  const nowMin = israelMinutes(now);
  const { rows } = await pool.query(
    `SELECT p.id, p.reminder_time
       FROM patients p
      WHERE p.reminder_time IS NOT NULL
        AND COALESCE(p.status, 'active') = 'active'
        AND p.reminder_sent_key IS DISTINCT FROM $1
        AND EXISTS (SELECT 1 FROM exercises e WHERE e.patient_id = p.id AND e.day_key = $1)
        AND NOT EXISTS (
          SELECT 1 FROM reports r
           WHERE r.patient_id = p.id AND r.day_key = $1 AND (
             r.unwell OR r.fatigue IS NOT NULL OR r.pain IS NOT NULL OR r.wellbeing IS NOT NULL
             OR COALESCE(r.notes, '') <> ''
             OR COALESCE(r.session_rpe, '{}') NOT IN ('{}', 'null', '')
             OR COALESCE(r.session_data, '{}') NOT IN ('{}', 'null', '')))`,
    [day]
  );
  let sent = 0;
  for (const p of rows) {
    const at = toMinutes(p.reminder_time);
    if (at == null || nowMin < at || nowMin - at > LATE_LIMIT_MIN) continue;
    // Mark first, so two runs at once never send twice.
    const claim = await pool.query(
      'UPDATE patients SET reminder_sent_key = $1 WHERE id = $2 AND reminder_sent_key IS DISTINCT FROM $1',
      [day, p.id]
    );
    if (!claim.rowCount) continue;
    const out = await push.sendToPatient(p.id, REMINDER);
    sent += out.sent;
  }
  return { sent };
}

function startDailyReminders() {
  const run = () => sendDueReminders().catch(err => console.error('[daily reminder]', err.message));
  setInterval(run, 60 * 1000);
}

module.exports = { sendDueReminders, startDailyReminders, toMinutes, REMINDER };
