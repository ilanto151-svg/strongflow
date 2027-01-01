// Run with: npm test (in client/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { haversineKm, startTrack, addFix, resumeTrack, speedKmh, distanceLine, solveDistance } from './distance.js';

// About 0.0009 degrees of latitude = 100 m
const at = (metersNorth, t, accuracy = 8) => ({ lat: 32 + metersNorth / 111195, lon: 34.8, accuracy, t });

test('straight walk of 1 km in 12 minutes', () => {
  let s = startTrack();
  for (let i = 0; i <= 100; i++) s = addFix(s, at(i * 10, i * 7200)); // 10 m every 7.2 s = 5 km/h
  assert.ok(Math.abs(s.km - 1) < 0.01, `km ${s.km}`);
  assert.equal(speedKmh(s.km, 12), 5);
  assert.equal(s.ms, 720000);
});

test('weak fixes and GPS jumps are skipped, standing still adds nothing', () => {
  let s = startTrack();
  s = addFix(s, at(0, 0));
  s = addFix(s, at(50, 30000, 80));   // weak: skipped
  s = addFix(s, at(2000, 35000));     // 2 km in 35 s: a jump, skipped
  s = addFix(s, at(1, 40000));        // 1 m: jitter
  assert.equal(s.km, 0);
  assert.equal(s.weak, 2);
  s = addFix(s, at(100, 100000));
  assert.ok(Math.abs(s.km - 0.1) < 0.002);
});

test('after the screen was off the gap is not counted', () => {
  let s = startTrack();
  s = addFix(s, at(0, 0));
  s = addFix(s, at(100, 72000));
  s = resumeTrack(s);
  s = addFix(s, at(600, 400000));     // first fix after: only a new start point
  assert.ok(Math.abs(s.km - 0.1) < 0.002);
  assert.equal(s.ms, 72000);
});

test('average speed needs distance and time', () => {
  assert.equal(speedKmh(3, 30), 6);
  assert.equal(speedKmh(0, 30), null);
  assert.equal(speedKmh(3, ''), null);
  assert.ok(Math.abs(haversineKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 111.19) < 0.1);
});

test('line for the therapist report', () => {
  assert.equal(distanceLine({ km: 2.4, min: 30, kmh: 4.8, source: 'gps' }), '2.4 km · 30 min · 4.8 km/h · GPS');
  assert.equal(distanceLine({ km: 5, source: 'typed' }), '5 km · typed by patient');
  assert.equal(distanceLine(null), '');
  assert.equal(distanceLine({ km: 3.4, min: 35, kmh: 5.8, source: 'gps', best: ['speed', 'distance'] }),
    '3.4 km (best) · 35 min · 5.8 km/h (best) · GPS');
});

test('fill in any two of distance, time and speed', () => {
  assert.equal(solveDistance({ km: '3', min: '30', kmh: '' }, ['km', 'min']).kmh, '6');
  assert.equal(solveDistance({ km: '3', min: '', kmh: '6' }, ['km', 'kmh']).min, '30');
  assert.equal(solveDistance({ km: '', min: '30', kmh: '5' }, ['min', 'kmh']).km, '2.5');
  // only the two typed last count: speed was worked out, then time changes -> speed again
  assert.equal(solveDistance({ km: '3', min: '20', kmh: '6' }, ['km', 'min']).kmh, '9');
});
