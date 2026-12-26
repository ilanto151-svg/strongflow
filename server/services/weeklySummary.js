// Read-only weekly summary of patients: who trained, who missed planned days,
// who reported high pain / effort / fatigue or low wellbeing.
//
// It only runs SELECT queries. It is written to the server log (Railway keeps
// logs 7 days and only the account owner can read them), so no password or
// token is needed to read it.
const { pool } = require('../pg');

const TZ = 'Asia/Jerusalem';
// Same fixed base as client/src/utils/calendar.js: day_key = days since this Sunday.
const EPOCH = Date.UTC(2026, 2, 22);
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const LIMITS = { pain: 6, fatigue: 8, wellbeingLow: 3, effort: 8, effortOverTarget: 2 };

function israelDateParts(d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  const get = t => Number(parts.find(p => p.type === t).value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

function todayKey(now = new Date()) {
  const { y, m, d } = israelDateParts(now);
  return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY_MS);
}

function keyToDate(key) {
  const dt = new Date(EPOCH + key * DAY_MS);
  return {
    date: dt.toISOString().slice(0, 10),
    weekday: WEEKDAYS[dt.getUTCDay()],
  };
}

function parseJson(text, fallback) {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

// session_rpe keys look like "2026-12-25_resistance" -> { resistance: 6 }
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

function targetFor(type, single, types) {
  const v = types?.[type];
  if (v !== undefined && v !== null && v !== '') return Number(v);
  return single != null ? Number(single) : null;
}

async function buildWeeklySummary({ days = 7, now = new Date() } = {}) {
  const n = Math.min(Math.max(parseInt(days, 10) || 7, 1), 31);
  const toKey = todayKey(now);
  const fromKey = toKey - n + 1;

  const [patientsRes, exercisesRes, reportsRes] = await Promise.all([
    pool.query(
      `SELECT id, name FROM patients
       WHERE COALESCE(status, 'active') = 'active'
       ORDER BY sort_order, name`
    ),
    pool.query(
      `SELECT patient_id, day_key, type, COUNT(*)::int AS n
       FROM exercises
       WHERE day_key BETWEEN $1 AND $2
       GROUP BY patient_id, day_key, type`,
      [fromKey, toKey]
    ),
    pool.query(
      `SELECT r.patient_id, r.day_key, r.pain, r.fatigue, r.wellbeing,
              r.notes, r.session_rpe, r.session_data,
              dp.planned_rpe, dp.planned_rpe_types
       FROM reports r
       LEFT JOIN day_plans dp
         ON dp.patient_id = r.patient_id AND dp.day_key = r.day_key
       WHERE r.day_key BETWEEN $1 AND $2
       ORDER BY r.day_key`,
      [fromKey, toKey]
    ),
  ]);

  // planned[pid][day] = { total, types: [...] }
  const planned = {};
  exercisesRes.rows.forEach(r => {
    const p = (planned[r.patient_id] ||= {});
    const d = (p[r.day_key] ||= { total: 0, types: [] });
    d.total += r.n;
    if (!d.types.includes(r.type)) d.types.push(r.type);
  });

  const reports = {};
  reportsRes.rows.forEach(r => { (reports[r.patient_id] ||= []).push(r); });

  const patients = patientsRes.rows.map(p => {
    const planDays = planned[p.id] || {};
    const reps = reports[p.id] || [];
    const reportedKeys = new Set(reps.map(r => r.day_key));

    const dayList = reps.map(r => {
      const sessionData = parseJson(r.session_data, {});
      const effort = effortByType(parseJson(r.session_rpe, {}));
      const targetTypes = parseJson(r.planned_rpe_types, {});
      const plannedDay = planDays[r.day_key];
      const types = [...new Set([...(plannedDay?.types || []), ...Object.keys(effort)])];
      const target = {};
      types.forEach(t => {
        const v = targetFor(t, r.planned_rpe, targetTypes);
        if (v != null && Number.isFinite(v)) target[t] = v;
      });
      const done = Object.values(sessionData).filter(e => e && e.done).length;
      const workout = Object.keys(effort).length > 0 || done > 0;

      const flags = [];
      if (r.pain != null && r.pain >= LIMITS.pain) flags.push('high_pain');
      if (r.fatigue != null && r.fatigue >= LIMITS.fatigue) flags.push('high_fatigue');
      if (r.wellbeing != null && r.wellbeing <= LIMITS.wellbeingLow) flags.push('low_wellbeing');
      const highEffort = Object.entries(effort).some(([t, v]) =>
        v >= LIMITS.effort || (target[t] != null && v >= target[t] + LIMITS.effortOverTarget));
      if (highEffort) flags.push('high_effort');

      return {
        ...keyToDate(r.day_key),
        kind: workout ? 'workout' : (plannedDay ? 'planned_day_checkin_only' : 'rest_day_checkin'),
        exercises_planned: plannedDay?.total || 0,
        exercises_done: done,
        effort,
        effort_target: target,
        pain: r.pain,
        fatigue: r.fatigue,
        wellbeing: r.wellbeing,
        has_note: !!(r.notes && String(r.notes).trim()),
        flags,
      };
    });

    const missed = Object.keys(planDays)
      .map(Number)
      .filter(k => !reportedKeys.has(k) && k < toKey) // today may still be in progress
      .sort((a, b) => a - b)
      .map(k => ({ ...keyToDate(k), exercises_planned: planDays[k].total }));

    const todayPlannedNoReport = planDays[toKey] && !reportedKeys.has(toKey);

    return {
      name: p.name,
      planned_days: Object.keys(planDays).length,
      workouts_reported: dayList.filter(d => d.kind === 'workout').length,
      missed_planned_days: missed,
      today_planned_not_reported_yet: !!todayPlannedNoReport,
      reports: dayList,
      flags: [...new Set(dayList.flatMap(d => d.flags))],
    };
  });

  return {
    from: keyToDate(fromKey).date,
    to: keyToDate(toKey).date,
    timezone: TZ,
    limits: {
      high_pain: `pain >= ${LIMITS.pain} of 10`,
      high_fatigue: `fatigue >= ${LIMITS.fatigue} of 10`,
      low_wellbeing: `wellbeing <= ${LIMITS.wellbeingLow} of 10`,
      high_effort: `session effort >= ${LIMITS.effort}, or >= target + ${LIMITS.effortOverTarget}`,
    },
    patients,
  };
}

// Writes the summary to the log as JSON lines (one per patient) so it can be
// read back from the Railway logs. `run` ties the lines together.
async function logWeeklySummary({ days, run }) {
  const s = await buildWeeklySummary({ days });
  const head = { run, from: s.from, to: s.to, timezone: s.timezone, limits: s.limits, patient_count: s.patients.length };
  console.log(`[summary] ${JSON.stringify({ part: 'start', ...head })}`);
  s.patients.forEach((p, i) => {
    console.log(`[summary] ${JSON.stringify({ part: 'patient', run, index: i + 1, ...p })}`);
  });
  console.log(`[summary] ${JSON.stringify({ part: 'end', run, patient_count: s.patients.length })}`);
  return s.patients.length;
}

module.exports = { buildWeeklySummary, logWeeklySummary, todayKey, keyToDate };
