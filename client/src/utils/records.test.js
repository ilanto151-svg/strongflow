// Run with: npm test (in client/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestsFor, newRecords, recordTitle } from './records.js';

const rep = (day_key, name, distance) => ({ day_key, session_data: { x: { name, distance } } });
const reports = [
  rep(10, 'Brisk walk', { km: 2.7, min: 30, kmh: 5.4 }),
  rep(11, 'Brisk walk', { km: 3.0, min: 35, kmh: 5.1 }),
  rep(12, 'Brisk walk', { km: 0.2, min: 5, kmh: 9.9 }),   // GPS jump: too short for speed or distance
  rep(12, 'Bike', { km: 10, min: 40, kmh: 15 }),          // another exercise
];

test('best earlier results per exercise, short jumps left out', () => {
  assert.deepEqual(bestsFor(reports, 'Brisk walk'), { kmh: 5.4, km: 3.0, min: 35 });
  assert.deepEqual(bestsFor([], 'Brisk walk'), { kmh: null, km: null, min: null });
});

test('the day itself is not its own best', () => {
  assert.deepEqual(bestsFor(reports, 'Brisk walk', 11), { kmh: 5.4, km: 2.7, min: 30 });
});

test('records: speed, distance, time, several, and none on a first workout', () => {
  const best = bestsFor(reports, 'Brisk walk');
  assert.deepEqual(newRecords({ km: 2.9, min: 30, kmh: 5.8 }, best), ['speed']);
  assert.deepEqual(newRecords({ km: 3.4, min: 35, kmh: 5.8 }, best), ['speed', 'distance']);
  assert.deepEqual(newRecords({ km: 3.2, min: 40, kmh: 4.8 }, best), ['distance', 'time']);
  assert.deepEqual(newRecords({ km: 0.3, min: 36, kmh: 12 }, best), ['time']);
  assert.deepEqual(newRecords({ km: 3, min: 30, kmh: 6 }, bestsFor([], 'Brisk walk')), []);
  assert.equal(recordTitle(['speed']), 'New best speed!');
  assert.equal(recordTitle(['speed', 'distance', 'time']), 'New best speed, distance and time!');
});
