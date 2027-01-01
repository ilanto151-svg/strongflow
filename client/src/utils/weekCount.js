// How many workouts the patient did in a week.
// A workout is one day that has a plan. It counts as done when the patient sent anything
// for that day (the check-in or Finish workout), or ticked every exercise of that day.
// "Not feeling well today" does not change the count (it is for the therapist): a day with a
// finished workout counts as done, a day without one is not done, like any other day.
import { dateToKey } from './calendar.js';

export function reportHasContent(r) {
  if (!r) return false;
  return r.fatigue != null || r.pain != null || r.wellbeing != null || !!r.notes
    || Object.keys(r.session_rpe || {}).length > 0
    || Object.keys(r.session_data || {}).length > 0;
}

// The same date string the Today screen uses for its checkmarks
export function dateStr(d) { return d.toISOString().split('T')[0]; }

export function weekWorkouts({ weekDays, exercises = [], reports = [], sentByDay = {}, done = {} }) {
  let planned = 0;
  let completed = 0;
  for (const d of weekDays) {
    const key = dateToKey(d);
    const dayEx = exercises.filter(e => e.day_key === key);
    if (dayEx.length === 0) continue;
    const report = reports.find(r => Number(r.day_key) === key);
    planned += 1;
    const sent = !!sentByDay[key] || reportHasContent(report);
    const ds = dateStr(d);
    const allTicked = dayEx.every(e => done[`${ds}_${e.instance_id}`]);
    if (sent || allTicked) completed += 1;
  }
  return { planned, done: completed };
}
