// How many workouts the patient did in a week.
// A workout is one day that has a plan. It counts as done when the patient sent anything
// for that day (the check-in or Finish workout), or ticked every exercise of that day.
// A day the patient marked "Not feeling well today" is left out: it is neither done nor missed.
import { dateToKey } from './calendar.js';

export function reportHasContent(r) {
  if (!r) return false;
  return r.fatigue != null || r.pain != null || r.wellbeing != null || !!r.notes
    || Object.keys(r.session_rpe || {}).length > 0
    || Object.keys(r.session_data || {}).length > 0;
}

// The same date string the Today screen uses for its checkmarks
export function dateStr(d) { return d.toISOString().split('T')[0]; }

export function weekWorkouts({ weekDays, exercises = [], reports = [], sentByDay = {}, done = {}, unwellByDay = {} }) {
  let planned = 0;
  let completed = 0;
  for (const d of weekDays) {
    const key = dateToKey(d);
    const dayEx = exercises.filter(e => e.day_key === key);
    if (dayEx.length === 0) continue;
    const report = reports.find(r => Number(r.day_key) === key);
    const unwell = key in unwellByDay ? unwellByDay[key] : !!report?.unwell;
    if (unwell) continue;
    planned += 1;
    const sent = !!sentByDay[key] || reportHasContent(report);
    const ds = dateStr(d);
    const allTicked = dayEx.every(e => done[`${ds}_${e.instance_id}`]);
    if (sent || allTicked) completed += 1;
  }
  return { planned, done: completed };
}
