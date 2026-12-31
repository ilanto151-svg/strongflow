// Automated checks for the most important parts of the server.
// They start the app against an empty test database (DATABASE_URL must point to one),
// so they never touch the real patients' data.
//
// Run:  DATABASE_URL=postgres://... npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!/test/i.test(process.env.DATABASE_URL || '')) {
  throw new Error('DATABASE_URL must point to a test database (its name must contain "test").');
}
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
delete process.env.GOOGLE_SCRIPT_URL; // never send real emails or backups from tests

const { pool, testPgConnection } = require('../pg');
const app = require('../app');

let server, base;
let therapistToken;
const A = { phone: '0501111111', pin: '1234' };
const B = { phone: '0502222222', pin: '5678' };

async function call(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

async function exercisesOn(pid, dayKey) {
  const r = await pool.query('SELECT name FROM exercises WHERE patient_id = $1 AND day_key = $2 ORDER BY sort_order', [pid, dayKey]);
  return r.rows.map(x => x.name);
}

before(async () => {
  // Start from an empty database every run.
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await testPgConnection();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  await new Promise(r => server.close(r));
  await pool.end();
});

// ── Therapist account ───────────────────────────────────────────────────────

test('therapist: first setup works once, then login needs the right password', async () => {
  const setup = await call('POST', '/auth/therapist/setup', { body: { email: 't@example.com', password: 'correct horse' } });
  assert.equal(setup.status, 200);
  assert.ok(setup.data.token);

  const again = await call('POST', '/auth/therapist/setup', { body: { email: 'x@example.com', password: 'other' } });
  assert.equal(again.status, 400, 'a second account must not be created');

  const wrong = await call('POST', '/auth/therapist/login', { body: { password: 'nope' } });
  assert.equal(wrong.status, 401);

  const ok = await call('POST', '/auth/therapist/login', { body: { password: 'correct horse' } });
  assert.equal(ok.status, 200);
  therapistToken = ok.data.token;
});

test('no token: patient data stays closed', async () => {
  assert.equal((await call('GET', '/patients')).status, 401);
});

// ── Patients and their 4-digit code ─────────────────────────────────────────

test('therapist adds two patients', async () => {
  for (const [p, name] of [[A, 'Patient A'], [B, 'Patient B']]) {
    const r = await call('POST', '/patients', { token: therapistToken, body: { name, phone: p.phone, status: 'active' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    p.id = r.data.id;
    assert.ok(p.id);
  }
});

test('patient login: first time sets the code, later only the right code works', async () => {
  const step1 = await call('POST', '/auth/patient/login', { body: { phone: A.phone } });
  assert.equal(step1.data.needPin, 'set');

  const set = await call('POST', '/auth/patient/login', { body: { phone: A.phone, pin: A.pin } });
  assert.equal(set.status, 200);

  const step1again = await call('POST', '/auth/patient/login', { body: { phone: A.phone } });
  assert.equal(step1again.data.needPin, 'enter');

  const wrong = await call('POST', '/auth/patient/login', { body: { phone: A.phone, pin: '0000' } });
  assert.equal(wrong.status, 401);

  const ok = await call('POST', '/auth/patient/login', { body: { phone: A.phone, pin: A.pin } });
  assert.equal(ok.status, 200);
  A.token = ok.data.token;

  const okB = await call('POST', '/auth/patient/login', { body: { phone: B.phone, pin: B.pin } });
  B.token = okB.data.token;

  const unknown = await call('POST', '/auth/patient/login', { body: { phone: '0509999999' } });
  assert.equal(unknown.status, 401);
});

test('a patient cannot see or change another patient', async () => {
  assert.equal((await call('GET', `/patients/${B.id}`, { token: A.token })).status, 403);
  assert.equal((await call('GET', `/reports/${B.id}`, { token: A.token })).status, 403);
  assert.equal((await call('POST', `/reports/${B.id}`, { token: A.token, body: { day_key: 1, pain: 9 } })).status, 403);
  assert.equal((await call('GET', '/patients', { token: A.token })).status, 403, 'patient list is for the therapist only');
});

// ── Reports ─────────────────────────────────────────────────────────────────

test('patient report: saved, and sending again updates the same day', async () => {
  const day = 20000;
  assert.equal((await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: day, pain: 3, fatigue: 4, wellbeing: 7, notes: 'ok' } })).status, 200);
  assert.equal((await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: day, pain: 5 } })).status, 200);

  const rows = (await pool.query('SELECT * FROM reports WHERE patient_id = $1 AND day_key = $2', [A.id, day])).rows;
  assert.equal(rows.length, 1, 'one report per day');
  assert.equal(rows[0].pain, 5);
  assert.equal(rows[0].fatigue, 4, 'values not sent again are kept');

  const seen = await call('GET', `/reports/${A.id}`, { token: therapistToken });
  assert.equal(seen.status, 200);
});

// ── Copying exercises ───────────────────────────────────────────────────────

const WEEK = 3000;            // a week far from today, so nothing else is on it
const SUN = WEEK * 7, MON = WEEK * 7 + 1;

async function addExercise(pid, day_key, name) {
  const r = await call('POST', `/exercises/${pid}`, { token: therapistToken, body: { day_key, name, type: 'resistance', sets: '3', reps: '10' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}

test('copy week: Append adds, Replace does not double, same week is refused', async () => {
  await addExercise(A.id, SUN, 'Squat');
  await addExercise(A.id, MON, 'Row');

  const body = mode => ({ src_week_offset: WEEK, dst_week_offset: WEEK + 1, mode });
  assert.equal((await call('POST', `/exercises/${A.id}/copy`, { token: therapistToken, body: body('append') })).status, 200);
  assert.equal((await call('POST', `/exercises/${A.id}/copy`, { token: therapistToken, body: body('append') })).status, 200);
  assert.deepEqual(await exercisesOn(A.id, SUN + 7), ['Squat', 'Squat'], 'Append twice keeps both');

  assert.equal((await call('POST', `/exercises/${A.id}/copy`, { token: therapistToken, body: body('replace') })).status, 200);
  assert.deepEqual(await exercisesOn(A.id, SUN + 7), ['Squat'], 'Replace leaves one copy');
  assert.deepEqual(await exercisesOn(A.id, MON + 7), ['Row']);

  const same = await call('POST', `/exercises/${A.id}/copy`, { token: therapistToken, body: { src_week_offset: WEEK, dst_week_offset: WEEK } });
  assert.equal(same.status, 400);
  assert.deepEqual(await exercisesOn(A.id, SUN), ['Squat'], 'source week untouched');
});

test('copy selected exercises: to another day, to another patient, never onto the same day', async () => {
  const tue = SUN + 2;
  const e1 = await addExercise(A.id, tue, 'Bridge');
  const e2 = await addExercise(A.id, tue, 'Plank');
  await addExercise(A.id, tue, 'Walk');

  const ids = [e1.instance_id, e2.instance_id];
  const toDay = await call('POST', `/exercises/${A.id}/copy-selected`, { token: therapistToken, body: { instance_ids: ids, dst_day_key: tue + 1, mode: 'append' } });
  assert.equal(toDay.status, 200, JSON.stringify(toDay.data));
  assert.deepEqual(await exercisesOn(A.id, tue + 1), ['Bridge', 'Plank'], 'only the ticked ones, in order');

  const toB = await call('POST', `/exercises/${A.id}/copy-selected`, { token: therapistToken, body: { instance_ids: ids, dst_pid: B.id, dst_day_key: tue, mode: 'replace' } });
  assert.equal(toB.status, 200);
  assert.deepEqual(await exercisesOn(B.id, tue), ['Bridge', 'Plank']);

  const sameDay = await call('POST', `/exercises/${A.id}/copy-selected`, { token: therapistToken, body: { instance_ids: ids, dst_day_key: tue } });
  assert.equal(sameDay.status, 400);
  assert.deepEqual(await exercisesOn(A.id, tue), ['Bridge', 'Plank', 'Walk'], 'source day untouched');

  const none = await call('POST', `/exercises/${A.id}/copy-selected`, { token: therapistToken, body: { instance_ids: [], dst_day_key: tue + 1 } });
  assert.equal(none.status, 400);

  const asPatient = await call('POST', `/exercises/${A.id}/copy-selected`, { token: A.token, body: { instance_ids: ids, dst_day_key: tue + 1 } });
  assert.equal(asPatient.status, 403, 'only the therapist copies');
});

// ── Weekly ring next to each patient ────────────────────────────────────────

test('weekly ring: counts days with a plan, and days the patient sent (a check-in counts too)', async () => {
  const W = 4000 * 7;                       // another empty week
  await addExercise(A.id, W + 1, 'Squat');  // Monday: 2 exercises = 1 workout
  await addExercise(A.id, W + 1, 'Row');
  await addExercise(A.id, W + 3, 'Walk');   // Wednesday
  await addExercise(A.id, W + 5, 'Bridge'); // Friday
  // Monday sent as a check-in only, Wednesday sent with nothing in it, Friday not sent
  await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: W + 1, pain: 2 } });
  await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: W + 3, session_rpe: {}, session_data: {} } });

  const r = await call('GET', `/therapist/week?week_key=${W}`, { token: therapistToken });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data[A.id], { planned: 3, done: 1 });
  assert.equal(r.data[B.id], undefined, 'no plan that week, no ring');

  assert.equal((await call('GET', `/therapist/week?week_key=${W}`, { token: A.token })).status, 403, 'patients cannot read it');
  assert.equal((await call('GET', '/therapist/week', { token: therapistToken })).status, 400);
});

test('start & end in one picture: the setting is saved, kept on copy, and the patient sees it', async () => {
  const day = SUN + 5;
  const r = await call('POST', `/exercises/${A.id}`, { token: therapistToken, body: { day_key: day, name: 'Bird dog', type: 'resistance', img_split: true } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.img_split, true);

  const plain = await addExercise(A.id, day, 'Squat');
  assert.equal(plain.img_split, false);

  const off = await call('PUT', `/exercises/${A.id}/${r.data.instance_id}`, { token: therapistToken, body: { ...r.data, img_split: false } });
  assert.equal(off.status, 200);
  const on = await call('PUT', `/exercises/${A.id}/${r.data.instance_id}`, { token: therapistToken, body: { ...r.data, img_split: true } });
  assert.equal(on.status, 200);

  const copied = await call('POST', `/exercises/${A.id}/copy-selected`, { token: therapistToken, body: { instance_ids: [r.data.instance_id], dst_day_key: day + 1, mode: 'append' } });
  assert.equal(copied.status, 200, JSON.stringify(copied.data));

  const seen = await call('GET', `/exercises/${A.id}`, { token: A.token });
  assert.equal(seen.status, 200);
  const birds = seen.data.filter(e => e.name === 'Bird dog');
  assert.equal(birds.length, 2);
  assert.ok(birds.every(e => e.img_split === true));
  assert.equal(seen.data.find(e => e.instance_id === plain.instance_id).img_split, false);
});

test('apply to plan: the patient\'s numbers go to the same exercise on later days, not earlier ones', async () => {
  const W = 3100 * 7;                       // a week nobody else uses
  const mk = (day, name, sets, reps, weight) => call('POST', `/exercises/${A.id}`, {
    token: therapistToken, body: { day_key: day, name, type: 'resistance', sets, reps, weight } });
  const before = (await mk(W, 'Glute bridge', '4', '4', '5')).data;
  const today  = (await mk(W + 2, 'Glute bridge', '4', '4', '5')).data;
  const later  = (await mk(W + 4, 'glute Bridge ', '4', '4', '5')).data;   // same exercise, other spelling
  const other  = (await mk(W + 4, 'Wall squat', '4', '4', '5')).data;
  const nextWk = (await mk(W + 9, 'Glute bridge', '4', '4', '5')).data;

  // The patient did 6 x 2 at 8 on day W+2
  const rep = await call('POST', `/reports/${A.id}`, { token: A.token, body: {
    day_key: W + 2, session_data: { [today.instance_id]: { name: 'Glute bridge', done: true, sets: '6', reps: '2', weight: '8' } } } });
  assert.equal(rep.status, 200);

  // Only the therapist can apply
  const asPatient = await call('POST', `/exercises/${A.id}/${today.instance_id}/apply-patient`, { token: A.token, body: { day_key: W + 2 } });
  assert.ok(asPatient.status === 401 || asPatient.status === 403);

  const r = await call('POST', `/exercises/${A.id}/${today.instance_id}/apply-patient`, { token: therapistToken, body: { day_key: W + 2 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.updated, 2);
  assert.deepEqual(r.data.day_keys, [W + 4, W + 9]);
  assert.ok(r.data.acked_changes[today.instance_id], 'marked as seen');

  const row = async id => (await pool.query('SELECT sets, reps, weight FROM exercises WHERE instance_id = $1', [id])).rows[0];
  assert.deepEqual(await row(later.instance_id),  { sets: '6', reps: '2', weight: '8' });
  assert.deepEqual(await row(nextWk.instance_id), { sets: '6', reps: '2', weight: '8' });
  assert.deepEqual(await row(today.instance_id),  { sets: '4', reps: '4', weight: '5' }, 'the reported day keeps its plan');
  assert.deepEqual(await row(before.instance_id), { sets: '4', reps: '4', weight: '5' }, 'earlier days are not changed');
  assert.deepEqual(await row(other.instance_id),  { sets: '4', reps: '4', weight: '5' }, 'other exercises are not changed');

  // Nothing reported for an exercise: refused, nothing changes
  const none = await call('POST', `/exercises/${A.id}/${other.instance_id}/apply-patient`, { token: therapistToken, body: { day_key: W + 4 } });
  assert.equal(none.status, 400);
});

// ── Whole or nothing ────────────────────────────────────────────────────────

const { hooks } = require('../services/tx');

// Makes the n-th query that matches `re` fail, as if the connection dropped halfway.
function failOn(re, n = 1) {
  let seen = 0;
  hooks.beforeQuery = text => {
    if (re.test(text) && ++seen === n) throw new Error('simulated failure halfway');
  };
}
function stopFailing() { hooks.beforeQuery = null; }

test('whole or nothing: a copy that fails halfway leaves both days as they were', async () => {
  const W = 3200 * 7;
  try {
    for (const name of ['Step up', 'Calf raise', 'Lunge']) await addExercise(A.id, W + 1, name);
    await addExercise(A.id, W + 2, 'Old exercise');

    // Replace the next day: the old exercise is deleted first, then the third insert fails
    failOn(/INSERT INTO exercises/, 3);
    const r = await call('POST', `/exercises/${A.id}/copy-selected`, { token: therapistToken, body: {
      instance_ids: (await pool.query('SELECT instance_id FROM exercises WHERE patient_id = $1 AND day_key = $2', [A.id, W + 1])).rows.map(x => x.instance_id),
      dst_day_key: W + 2, mode: 'replace' } });
    stopFailing();
    assert.equal(r.status, 500);
    assert.deepEqual(await exercisesOn(A.id, W + 2), ['Old exercise'], 'nothing deleted, nothing half copied');
    assert.deepEqual(await exercisesOn(A.id, W + 1), ['Step up', 'Calf raise', 'Lunge']);

    // Copy week, failing on the second day's insert: no day of the target week changes
    await addExercise(A.id, W + 3, 'Row');
    failOn(/INSERT INTO exercises/, 4);
    const wk = await call('POST', `/exercises/${A.id}/copy`, { token: therapistToken, body: { src_week_offset: 3200, dst_week_offset: 3201, mode: 'append' } });
    stopFailing();
    assert.equal(wk.status, 500);
    const target = await pool.query('SELECT count(*)::int AS n FROM exercises WHERE patient_id = $1 AND day_key BETWEEN $2 AND $3', [A.id, 3201 * 7, 3201 * 7 + 6]);
    assert.equal(target.rows[0].n, 0, 'target week still empty');

    // Without a failure the same copy works
    const ok = await call('POST', `/exercises/${A.id}/copy`, { token: therapistToken, body: { src_week_offset: 3200, dst_week_offset: 3201, mode: 'append' } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await exercisesOn(A.id, 3201 * 7 + 2), ['Old exercise']);
  } finally { stopFailing(); }
});

test('whole or nothing: Global Rules saves all exercises at once, or none', async () => {
  const W = 3300 * 7;
  try {
    const a = await addExercise(A.id, W, 'Press');
    const b = await addExercise(A.id, W, 'Pull');
    const set = (ex, reps) => ({ ...ex, reps, intervals: '[]' });

    failOn(/UPDATE exercises/, 2);
    const bad = await call('PUT', `/exercises/${A.id}/bulk`, { token: therapistToken, body: { exercises: [set(a, '12'), set(b, '12')] } });
    stopFailing();
    assert.equal(bad.status, 500);
    const reps = async () => (await pool.query('SELECT name, reps FROM exercises WHERE patient_id = $1 AND day_key = $2 ORDER BY sort_order', [A.id, W])).rows.map(r => r.reps);
    assert.deepEqual(await reps(), ['10', '10'], 'the first one was not saved alone');

    const good = await call('PUT', `/exercises/${A.id}/bulk`, { token: therapistToken, body: { exercises: [set(a, '12'), set(b, '15')] } });
    assert.equal(good.status, 200, JSON.stringify(good.data));
    assert.deepEqual(await reps(), ['12', '15']);

    assert.equal((await call('PUT', `/exercises/${A.id}/bulk`, { token: A.token, body: { exercises: [set(a, '1')] } })).status === 200, false, 'patients cannot use it');
    assert.equal((await call('PUT', `/exercises/${A.id}/bulk`, { token: therapistToken, body: { exercises: [] } })).status, 400);
  } finally { stopFailing(); }
});
