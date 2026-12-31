// Read-only weekly summary of patients: who trained, who missed planned days,
// who reported high pain / effort / fatigue or low wellbeing.
//
// It only runs SELECT queries and never writes anything about patients to the log.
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

// Last `days` days up to today, for Claude's weekly summary (all active patients).
async function buildWeeklySummary({ days = 7, now = new Date() } = {}) {
  const n = Math.min(Math.max(parseInt(days, 10) || 7, 1), 31);
  const toKey = todayKey(now);
  return buildSummary({ fromKey: toKey - n + 1, toKey, now });
}

function dateToKey(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return null;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - EPOCH) / DAY_MS);
}

// Any date range. therapistId limits it to that therapist's patients;
// withInactive also lists patients marked inactive; detail adds day-by-day rows
// and the time of every visit (for the therapist's Insights screen).
async function buildSummary({ fromKey, toKey, therapistId = null, withInactive = false, detail = false, now = new Date() }) {
  const nowKey = todayKey(now);

  const [patientsRes, exercisesRes, reportsRes, usageRes, usageSinceRes] = await Promise.all([
    pool.query(
      `SELECT id, name, COALESCE(status, 'active') AS status FROM patients
       WHERE ($1::text IS NULL OR therapist_id = $1)
         AND ($2::boolean OR COALESCE(status, 'active') = 'active')
       ORDER BY sort_order, name`,
      [therapistId, withInactive]
    ),
    pool.query(
      `SELECT patient_id, day_key, type, COUNT(*)::int AS n
       FROM exercises
       WHERE day_key BETWEEN $1 AND $2
       GROUP BY patient_id, day_key, type`,
      [fromKey, toKey]
    ),
    pool.query(
      `SELECT r.patient_id, r.day_key, r.pain, r.fatigue, r.wellbeing, r.unwell,
              r.notes, r.session_rpe, r.session_data,
              dp.planned_rpe, dp.planned_rpe_types
       FROM reports r
       LEFT JOIN day_plans dp
         ON dp.patient_id = r.patient_id AND dp.day_key = r.day_key
       WHERE r.day_key BETWEEN $1 AND $2
       ORDER BY r.day_key`,
      [fromKey, toKey]
    ),
    pool.query(
      `SELECT patient_id, action, detail, secs, at,
              to_char(at AT TIME ZONE $3, 'YYYY-MM-DD') AS local_date,
              EXTRACT(HOUR FROM at AT TIME ZONE $3)::int AS local_hour,
              EXTRACT(DOW  FROM at AT TIME ZONE $3)::int AS local_dow,
              to_char(at AT TIME ZONE $3, 'HH24:MI') AS local_time
       FROM usage_events
       WHERE (at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
       ORDER BY at`,
      [keyToDate(fromKey).date, keyToDate(toKey).date, TZ]
    ),
    pool.query(`SELECT MIN(at) AS since FROM usage_events`),
  ]);

  const usage = {};
  usageRes.rows.forEach(r => { (usage[r.patient_id] ||= []).push(r); });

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
      if (r.unwell) flags.push('not_feeling_well');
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
      .filter(k => !reportedKeys.has(k) && k < nowKey) // today may still be in progress
      .sort((a, b) => a - b)
      .map(k => ({ ...keyToDate(k), exercises_planned: planDays[k].total }));

    const todayPlannedNoReport = toKey >= nowKey && planDays[nowKey] && !reportedKeys.has(nowKey);

    const flagged = dayList
      .filter(d => d.flags.length)
      .map(d => ({
        date: d.date, weekday: d.weekday, flags: d.flags,
        pain: d.pain, fatigue: d.fatigue, wellbeing: d.wellbeing,
        effort: d.effort, effort_target: d.effort_target,
      }));

    return {
      name: p.name,
      planned_days: Object.keys(planDays).length,
      workouts: dayList.filter(d => d.kind === 'workout').map(d => d.date),
      checkins_only: dayList.filter(d => d.kind !== 'workout').map(d => d.date),
      missed_planned_days: missed.map(m => m.date),
      today_planned_not_reported_yet: !!todayPlannedNoReport,
      flagged_days: flagged,
      days_with_note: dayList.filter(d => d.has_note).length,
      usage: usageFor(usage[p.id] || [], dayList.map(d => d.date)),
      ...(detail ? { id: p.id, status: p.status, days: dayRows(planDays, dayList, usage[p.id] || [], nowKey), visits: visitsOf(usage[p.id] || []) } : {}),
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
    usage_recorded_since: usageSinceRes.rows[0]?.since || null,
    patients,
  };
}

// One row per date that has a plan, a report or app use.
function dayRows(planDays, dayList, usageRows, nowKey) {
  const rows = {};
  const row = date => (rows[date] ||= { date, planned: 0, kind: null, flags: [], opens: 0, secs: 0 });
  Object.entries(planDays).forEach(([k, v]) => {
    const r = row(keyToDate(Number(k)).date);
    r.planned = v.total;
    if (Number(k) < nowKey) r.kind = 'missed';
  });
  dayList.forEach(d => {
    const r = row(d.date);
    r.kind = d.kind === 'workout' ? 'workout' : 'checkin';
    r.flags = d.flags;
    r.pain = d.pain; r.fatigue = d.fatigue; r.wellbeing = d.wellbeing;
    r.effort = d.effort; r.done = d.exercises_done;
  });
  usageRows.forEach(u => {
    const r = row(u.local_date);
    if (u.action === 'app_open' || u.action === 'app_show') r.opens += 1;
    if (u.action === 'app_hide' && u.secs) r.secs += u.secs;
  });
  return Object.values(rows).sort((a, b) => a.date.localeCompare(b.date));
}

// When the app came on screen: date, time and how (icon, browser, notification, back).
function visitsOf(usageRows) {
  return usageRows
    .filter(u => u.action === 'app_open' || u.action === 'app_show')
    .slice(-300)
    .map(u => ({ date: u.local_date, time: u.local_time, how: u.action === 'app_show' ? 'back' : (u.detail || 'browser') }));
}

function partOfDay(hour) {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

// Usage for one patient over the range: rows are usage_events with Israel date/hour.
function usageFor(rows, reportDates) {
  const count = {};
  const add = key => { count[key] = (count[key] || 0) + 1; };
  const dates = new Set();
  const times = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  const weekdays = {};
  let secs = 0;
  let lastSeen = null;
  let notif = null;

  rows.forEach(r => {
    add(r.detail ? `${r.action}:${r.detail}` : r.action);
    dates.add(r.local_date);
    lastSeen = r.at;
    if (r.action === 'app_hide' && r.secs) secs += r.secs;
    if (r.action === 'notif_state') notif = r.detail;
    if (r.action === 'app_open' || r.action === 'app_show') {
      times[partOfDay(r.local_hour)] += 1;
      const wd = WEEKDAYS[r.local_dow];
      weekdays[wd] = (weekdays[wd] || 0) + 1;
    }
  });

  const c = k => count[k] || 0;
  const sum = (...keys) => keys.reduce((s, k) => s + c(k), 0);
  const reported = new Set(reportDates);
  const activeDays = [...dates].sort();
  const minutes = Math.round(secs / 60);

  return {
    opened: rows.length > 0,
    opens: c('app_open:installed') + c('app_open:browser') + c('app_open:push'),
    opens_from_home_screen_icon: c('app_open:installed'),
    opens_in_browser: c('app_open:browser'),
    opens_from_notification: c('app_open:push') + c('push_tap'),
    returns_to_app: c('app_show'),
    active_days: activeDays,
    days_opened_without_report: activeDays.filter(d => !reported.has(d)),
    minutes_on_screen: minutes,
    seconds_on_screen: secs, // counted each time the app leaves the screen
    minutes_per_active_day: activeDays.length ? Math.round(minutes / activeDays.length) : 0,
    time_of_day: times,
    weekdays,
    last_seen: lastSeen,
    notifications: notif, // latest permission seen in the range, if it changed or was first seen
    tabs: { today: c('tab:today'), plan: c('tab:plan'), progress: c('tab:progress') },
    plan_month_view: c('plan_mode:month'),
    other_days_opened: c('day_pick'),
    exercises_ticked_done: c('exercise_done'),
    exercises_unticked: c('exercise_undone'),
    timer: {
      started: sum('timer_start:single', 'timer_start:sets'),
      next_exercise: c('timer_next'),
      finished: c('timer_done'),
      stopped_early: c('timer_stop'),
      voice_off: c('voice:off'),
    },
    finish_workout: {
      opened: sum('finish_open:workout', 'finish_open:checkin'),
      sent: sum('finish_sent:workout', 'finish_sent:checkin'),
      closed_without_sending: c('finish_close'),
      send_failed: c('finish_failed'),
    },
    install_hint: { not_now: c('install_hint:not_now'), install_tap: c('install_hint:install_tap'), installed: c('install_hint:installed') },
    notification_prompt: {
      turned_on: c('notif_prompt:granted'),
      refused: c('notif_prompt:denied'),
      not_now: c('notif_prompt:not_now'),
    },
    offline_views: c('offline_view'),
  };
}

module.exports = { buildWeeklySummary, buildSummary, dateToKey, todayKey, keyToDate };
