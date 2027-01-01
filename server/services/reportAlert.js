// A short push to the therapist when a patient sends a day with high pain, high fatigue,
// or an effort (RPE) well above the plan. Sent once per reason per day: sending the same
// day again only alerts for something new.
const { pool } = require('../pg');
const push = require('./push');
const { todayKey } = require('./weeklySummary');
const { TYPE_LABELS } = require('./exerciseTypes');

const LIMITS = { pain: 8, fatigue: 8, rpeAbovePlan: 2 };

function parseJson(text, fallback) {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

// session_rpe keys look like "2026-12-25_resistance" (or just "resistance")
function effortByType(sessionRpe) {
  const out = {};
  Object.entries(sessionRpe || {}).forEach(([key, value]) => {
    if (value === '' || value == null) return;
    const type = key.includes('_') ? key.slice(key.indexOf('_') + 1) : key;
    const n = Number(value);
    if (Number.isFinite(n)) out[type] = n;
  });
  return out;
}

// What in this report is worth a push: [{ key, text }]
function reasonsFor(report, plan) {
  const out = [];
  if (report.unwell) out.push({ key: 'unwell', text: 'Not feeling well today' });
  const pain = Number(report.pain), fatigue = Number(report.fatigue);
  if (report.pain != null && pain >= LIMITS.pain) out.push({ key: 'pain', text: `Pain ${pain}` });
  if (report.fatigue != null && fatigue >= LIMITS.fatigue) out.push({ key: 'fatigue', text: `Fatigue ${fatigue}` });
  const types = parseJson(plan?.planned_rpe_types, {});
  const single = plan?.planned_rpe ?? null;
  Object.entries(effortByType(parseJson(report.session_rpe, {}))).forEach(([type, rpe]) => {
    const t = types[type] ?? single;
    if (t == null || t === '') return;
    if (rpe - Number(t) >= LIMITS.rpeAbovePlan) {
      out.push({ key: `rpe_${type}`, text: `RPE ${TYPE_LABELS[type] || type} ${rpe} (plan ${Number(t)})` });
    }
  });
  return out;
}

// Called after a patient saves a report. Never throws: a failed push must not fail the save.
async function alertTherapistIfNeeded(patientId, dayKey) {
  try {
    if (!push.enabled) return { sent: false, reason: 'not_configured' };
    const key = Number(dayKey);
    if (!Number.isInteger(key) || Math.abs(todayKey() - key) > 1) return { sent: false, reason: 'not_recent' };

    const { rows } = await pool.query(
      `SELECT r.pain, r.fatigue, r.unwell, r.session_rpe, r.alerts_sent, dp.planned_rpe, dp.planned_rpe_types,
              p.name, p.therapist_id, p.status
         FROM reports r
         JOIN patients p ON p.id = r.patient_id
         LEFT JOIN day_plans dp ON dp.patient_id = r.patient_id AND dp.day_key = r.day_key
        WHERE r.patient_id = $1 AND r.day_key = $2 LIMIT 1`,
      [patientId, key]
    );
    const r = rows[0];
    if (!r || !r.therapist_id) return { sent: false, reason: 'no_report' };

    const already = new Set(parseJson(r.alerts_sent, []));
    const fresh = reasonsFor(r, r).filter(x => !already.has(x.key));
    if (!fresh.length) return { sent: false, reason: 'nothing_new' };

    const out = await push.sendToTherapist(r.therapist_id, {
      title: r.name || 'Patient',
      body: fresh.map(x => x.text).join(' · '),
      url: '/therapist',
      tag: `report-${patientId}-${key}`,
    });
    await pool.query('UPDATE reports SET alerts_sent = $1 WHERE patient_id = $2 AND day_key = $3',
      [JSON.stringify([...already, ...fresh.map(x => x.key)]), patientId, key]);
    return { sent: out.sent > 0, reasons: fresh.map(x => x.key), devices: out.devices };
  } catch (err) {
    console.error('[report alert] failed:', err.message);
    return { sent: false, reason: 'error' };
  }
}

module.exports = { alertTherapistIfNeeded, reasonsFor, LIMITS };
