// Run with: npm test (in client/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekWorkouts } from './weekCount.js';
import { dateToKey } from './calendar.js';

const sun = new Date('2026-12-27T00:00:00');
const weekDays = Array.from({ length: 7 }, (_, i) => { const d = new Date(sun); d.setDate(sun.getDate() + i); return d; });
const key = i => dateToKey(weekDays[i]);
const ds = i => weekDays[i].toISOString().split('T')[0];
const exercises = [
  { instance_id: 'a', day_key: key(2) }, { instance_id: 'b', day_key: key(2) }, // Tuesday: 2 exercises
  { instance_id: 'c', day_key: key(3) },                                       // Wednesday: 1 exercise
];

test('counts days with a plan, not exercises or types', () => {
  assert.deepEqual(weekWorkouts({ weekDays, exercises }), { planned: 2, done: 0 });
});

test('a day sent as a check-in only (no workout data) still counts as done', () => {
  const reports = [{ day_key: key(2), pain: 2, fatigue: 3, wellbeing: 7, session_rpe: {}, session_data: {} }];
  assert.equal(weekWorkouts({ weekDays, exercises, reports }).done, 1);
});

test('two days sent: one from the server, one sent just now on this phone', () => {
  const reports = [{ day_key: key(2), session_data: { a: { done: true } } }];
  const sentByDay = { [key(3)]: { pain: 1 } };
  assert.equal(weekWorkouts({ weekDays, exercises, reports, sentByDay }).done, 2);
});

test('a day with every exercise ticked counts even before it is sent', () => {
  const done = { [`${ds(3)}_c`]: true, [`${ds(2)}_a`]: true };
  assert.equal(weekWorkouts({ weekDays, exercises, done }).done, 1); // Tuesday has only 1 of 2 ticked
});

test('day_key that comes back as text still matches', () => {
  const reports = [{ day_key: String(key(3)), notes: 'ok' }];
  assert.equal(weekWorkouts({ weekDays, exercises, reports }).done, 1);
});

test('an empty report does not count', () => {
  const reports = [{ day_key: key(2), session_rpe: {}, session_data: {} }];
  assert.equal(weekWorkouts({ weekDays, exercises, reports }).done, 0);
});

test('"Not feeling well today" does not change the count', () => {
  // marked, no workout: planned and not done, like any other day
  const unwellOnly = [{ day_key: key(2), unwell: true, session_rpe: {}, session_data: {} }];
  assert.deepEqual(weekWorkouts({ weekDays, exercises, reports: unwellOnly }), { planned: 2, done: 0 });
  // marked and still trained and sent: counts as done
  const trained = [{ day_key: key(2), unwell: true, pain: 3, session_rpe: {}, session_data: { a: { done: true } } }];
  assert.deepEqual(weekWorkouts({ weekDays, exercises, reports: trained }), { planned: 2, done: 1 });
});
