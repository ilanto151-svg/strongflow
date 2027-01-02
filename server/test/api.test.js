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

test('new report dot: shows after the patient sends, goes away when the therapist opens the patient', async () => {
  await call('POST', `/therapist/patients/${A.id}/seen`, { token: therapistToken });
  let r = await call('GET', '/therapist/unseen', { token: therapistToken });
  assert.equal(r.status, 200);
  assert.equal(r.data[A.id], undefined, 'nothing new right after opening');
  await new Promise(done => setTimeout(done, 1100));
  await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: 4100 * 7, pain: 3 } });
  r = await call('GET', '/therapist/unseen', { token: therapistToken });
  assert.equal(r.data[A.id], true, 'a new report shows the dot');
  assert.equal((await call('POST', `/therapist/patients/${A.id}/seen`, { token: therapistToken })).status, 200);
  r = await call('GET', '/therapist/unseen', { token: therapistToken });
  assert.equal(r.data[A.id], undefined, 'opened: the dot goes away');
  assert.equal((await call('GET', '/therapist/unseen', { token: A.token })).status, 403, 'patients cannot read it');
  assert.equal((await call('POST', '/therapist/patients/nope/seen', { token: therapistToken })).status, 404);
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

test('exercise library: picture kept once, no numbers, filled from plans without repeats, closed to patients', async () => {
  const pic = 'data:image/png;base64,' + Buffer.from('library-photo-1').toString('base64');
  const W = 3400 * 7;
  // An exercise already in a plan, with numbers and a picture
  const planned = await call('POST', `/exercises/${A.id}`, { token: therapistToken, body: { day_key: W,
    instance_id: 'lib-src-1', type: 'resistance', name: 'Step up', equipment: 'Step', sets: '3', reps: '10', weight: '2 kg',
    img_data: pic, intervals: '[]' } });
  assert.equal(planned.status, 200, JSON.stringify(planned.data));
  await call('POST', `/exercises/${B.id}`, { token: therapistToken, body: { day_key: W,
    instance_id: 'lib-src-2', type: 'resistance', name: 'step up ', sets: '2', reps: '5', intervals: '[]' } });

  // Same picture under another name, and an exercise with no picture
  await call('POST', `/exercises/${B.id}`, { token: therapistToken, body: { day_key: W,
    instance_id: 'lib-src-3', type: 'resistance', name: 'Step-up (box)', img_data: pic, intervals: '[]' } });
  await call('POST', `/exercises/${B.id}`, { token: therapistToken, body: { day_key: W,
    instance_id: 'lib-src-4', type: 'resistance', name: 'No picture here', intervals: '[]' } });

  assert.equal((await call('GET', '/library', { token: A.token })).status, 403, 'patients cannot open the library');

  const count = await call('GET', '/library/from-plans', { token: therapistToken });
  assert.equal(count.status, 200);
  const before = count.data.count;
  assert.ok(before >= 1);

  const fill = await call('POST', '/library/from-plans', { token: therapistToken });
  assert.equal(fill.data.added, before);
  assert.equal((await call('GET', '/library/from-plans', { token: therapistToken })).data.count, 0, 'a second fill adds nothing');

  const list = (await call('GET', '/library', { token: therapistToken })).data;
  const step = list.filter(x => /step/i.test(x.name));
  assert.equal(step.length, 1, 'the same exercise in two plans, and the same picture under another name, come in once');
  assert.match(step[0].img_data, /\/api\/img\/[a-f0-9]{64}$/, 'the picture comes as a link');
  assert.equal(step[0].name, 'Step-up (box)', 'the newest one is kept');
  assert.equal(step[0].sets, undefined, 'no sets/reps/weight in the library');
  assert.ok(!list.some(x => x.name === 'No picture here'), 'exercises without a picture are not offered');

  // Repeats already in the library are found and removed only when asked
  const repeat = await call('POST', '/library', { token: therapistToken, body: { type: 'resistance', name: 'Another name', img_data: step[0].img_data } });
  assert.equal(repeat.status, 201);
  const dups = (await call('GET', '/library/duplicates', { token: therapistToken })).data;
  assert.deepEqual(dups.map(d => d.id), [repeat.data.id], 'the newer repeat is the one to remove');
  assert.equal((await call('GET', '/library', { token: therapistToken })).data.length, list.length + 1, 'nothing removed before asking');
  const rm = await call('POST', '/library/remove-duplicates', { token: therapistToken, body: { ids: [repeat.data.id, step[0].id] } });
  assert.equal(rm.data.removed, 1, 'only the repeat goes, not the original sent by mistake');
  assert.equal((await call('GET', '/library', { token: therapistToken })).data.length, list.length);

  // A new library exercise of a new type, then added to a patient's day with the picture link
  const pic2 = 'data:image/png;base64,' + Buffer.from('library-photo-2').toString('base64');
  const made = await call('POST', '/library', { token: therapistToken, body: { type: 'balance', name: 'Single leg stand', equipment: 'Chair', img_data: pic2, sets: '9' } });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.equal((await call('POST', '/library', { token: therapistToken, body: { type: 'yoga', name: 'x' } })).status, 400);

  const img = await fetch(made.data.img_data);
  assert.equal(img.status, 200, 'the library picture can be shown');

  const add = await call('POST', `/exercises/${A.id}`, { token: therapistToken, body: { day_key: W + 1,
    instance_id: 'lib-use-1', type: 'balance', name: made.data.name, equipment: made.data.equipment, img_data: made.data.img_data, intervals: '[]' } });
  assert.equal(add.status, 200, JSON.stringify(add.data));
  const row = (await pool.query("SELECT e.type, i.img_data, e.sets FROM exercises e LEFT JOIN exercise_images i ON i.hash = e.img_hash WHERE e.instance_id = 'lib-use-1'")).rows[0];
  assert.equal(row.type, 'balance');
  assert.equal(row.img_data, pic2, 'the plan gets the library picture');
  assert.equal(row.sets || '', '', 'numbers stay empty for the therapist to fill');

  // Changing or deleting the library exercise does not touch the plan
  const edited = await call('PUT', `/library/${made.data.id}`, { token: therapistToken, body: { ...made.data, name: 'One leg stand', img_data: '' } });
  assert.equal(edited.status, 200);
  assert.equal((await call('DELETE', `/library/${made.data.id}`, { token: therapistToken })).status, 200);
  const still = (await pool.query("SELECT e.name, i.img_data FROM exercises e LEFT JOIN exercise_images i ON i.hash = e.img_hash WHERE e.instance_id = 'lib-use-1'")).rows[0];
  assert.equal(still.name, 'Single leg stand');
  assert.equal(still.img_data, pic2);
});

test('exercise library: deleted or "Not now" exercises are not offered again; delete several at once', async () => {
  const W = 3500 * 7;
  const pic = n => 'data:image/png;base64,' + Buffer.from('lib-again-' + n).toString('base64');
  for (const n of [1, 2, 3]) {
    const r = await call('POST', `/exercises/${A.id}`, { token: therapistToken, body: { day_key: W, instance_id: `again-${n}`,
      type: 'stretching', name: `Stretch ${n}`, body_area: 'רגליים', img_data: pic(n), intervals: '[]' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  const offered = async () => (await call('GET', '/library/from-plans', { token: therapistToken })).data.count;
  assert.ok(await offered() >= 3);
  await call('POST', '/library/from-plans', { token: therapistToken });
  const mine = (await call('GET', '/library', { token: therapistToken })).data.filter(x => /^Stretch /.test(x.name));
  assert.equal(mine.length, 3);
  assert.equal(mine[0].body_area, 'רגליים', 'the body area comes along');

  const del = await call('POST', '/library/delete-many', { token: therapistToken, body: { ids: mine.map(x => x.id) } });
  assert.equal(del.data.removed, 3);
  assert.equal(await offered(), 0, 'deleted exercises are not offered back');
  assert.equal((await pool.query("SELECT count(*)::int n FROM exercises WHERE instance_id LIKE 'again-%'")).rows[0].n, 3, 'plans keep them');

  await call('POST', `/exercises/${A.id}`, { token: therapistToken, body: { day_key: W, instance_id: 'again-4',
    type: 'balance', name: 'Tandem stand', img_data: pic(4), intervals: '[]' } });
  assert.equal(await offered(), 1);
  assert.equal((await call('POST', '/library/from-plans/dismiss', { token: therapistToken })).data.dismissed, 1);
  assert.equal(await offered(), 0, '"Not now" keeps it from coming back');
  assert.equal((await call('POST', '/library/delete-many', { token: B.token, body: { ids: ['x'] } })).status, 403);
});

test('shared pictures: each picture kept once, copies keep it, removing clears it, old rows are moved', async () => {
  const { moveImagesToSharedStore } = require('../pg');
  const W = 3600 * 7;
  const pic = 'data:image/png;base64,' + Buffer.from('shared-photo-1').toString('base64');
  const imgRows = async () => (await pool.query('SELECT count(*)::int n FROM exercise_images WHERE img_data = $1', [pic])).rows[0].n;
  for (const n of [1, 2]) {
    const r = await call('POST', `/exercises/${A.id}`, { token: therapistToken, body: { day_key: W, instance_id: `sh-${n}`,
      type: 'resistance', name: `Shared ${n}`, img_data: pic, intervals: '[]' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  assert.equal(await imgRows(), 1, 'two exercises with the same picture keep it once');
  const rows = (await pool.query("SELECT img_data, img_hash FROM exercises WHERE instance_id LIKE 'sh-%'")).rows;
  assert.ok(rows.every(r => r.img_data === null && r.img_hash), 'the plan rows keep only the hash');

  // The patient and the therapist still get the picture by its link
  const list = (await call('GET', `/exercises/${A.id}`, { token: A.token })).data;
  const ex = list.find(x => x.instance_id === 'sh-1');
  const img = await fetch(ex.img_data);
  assert.equal(img.status, 200);
  assert.equal(Buffer.from(await img.arrayBuffer()).toString(), 'shared-photo-1');

  // Copy the week: the copies show the same picture, still stored once
  const copy = await call('POST', `/exercises/${A.id}/copy`, { token: therapistToken, body: { src_week_offset: 3600, dst_week_offset: 3601, mode: 'append' } });
  assert.equal(copy.status, 200, JSON.stringify(copy.data));
  const copied = (await pool.query('SELECT img_hash FROM exercises WHERE patient_id = $1 AND day_key = $2', [A.id, 3601 * 7])).rows;
  assert.equal(copied.length, 2);
  assert.ok(copied.every(r => r.img_hash === rows[0].img_hash), 'copies keep the picture');
  assert.equal(await imgRows(), 1);
  const toB = await call('POST', `/exercises/${A.id}/copy-selected`, { token: therapistToken, body: { instance_ids: ['sh-1'], dst_pid: B.id, dst_day_key: W, mode: 'append' } });
  assert.equal(toB.status, 200, JSON.stringify(toB.data));
  assert.equal((await pool.query('SELECT img_hash FROM exercises WHERE patient_id = $1 AND day_key = $2', [B.id, W])).rows[0].img_hash, rows[0].img_hash, 'a copy to another patient keeps the picture');

  // Saving without changing the picture keeps it; removing it clears it
  const keep = await call('PUT', `/exercises/${A.id}/sh-1`, { token: therapistToken, body: { ...ex, reps: '12' } });
  assert.equal(keep.status, 200, JSON.stringify(keep.data));
  assert.equal((await pool.query("SELECT img_hash FROM exercises WHERE instance_id = 'sh-1'")).rows[0].img_hash, rows[0].img_hash);
  await call('PUT', `/exercises/${A.id}/sh-2`, { token: therapistToken, body: { ...ex, instance_id: 'sh-2', img_data: '' } });
  assert.equal((await pool.query("SELECT img_hash FROM exercises WHERE instance_id = 'sh-2'")).rows[0].img_hash, null);

  // A row from before the change, holding its own copy, is moved on start
  const old = 'data:image/png;base64,' + Buffer.from('old-style-photo').toString('base64');
  await pool.query('ALTER TABLE exercises DISABLE TRIGGER trg_exercises_img_hash');
  await pool.query(`INSERT INTO exercises (id, patient_id, day_key, instance_id, type, name, img_data) VALUES ('old-1', $1, $2, 'old-i-1', 'resistance', 'Old', $3), ('old-2', $1, $2, 'old-i-2', 'resistance', 'Old 2', $3)`, [A.id, W + 3, old]);
  await pool.query('ALTER TABLE exercises ENABLE TRIGGER trg_exercises_img_hash');
  await moveImagesToSharedStore();
  const moved = (await pool.query("SELECT e.img_data AS own, i.img_data FROM exercises e JOIN exercise_images i ON i.hash = e.img_hash WHERE e.id IN ('old-1','old-2')")).rows;
  assert.equal(moved.length, 2, 'both old rows point to the shared picture');
  assert.ok(moved.every(r => r.own === null && r.img_data === old), 'the picture is the same one, kept once');
});

test('report alert: high pain, fatigue or effort above plan sends one short push to the therapist, once per reason', async () => {
  const push = require('../services/push');
  const { alertTherapistIfNeeded } = require('../services/reportAlert');
  const { todayKey } = require('../services/weeklySummary');
  const sent = [];
  const saved = { enabled: push.enabled, send: push.sendToTherapist };
  push.enabled = true;
  push.sendToTherapist = async (tid, payload) => { sent.push({ tid, payload }); return { devices: 1, sent: 1 }; };
  try {
    const day = todayKey();
    await call('PUT', `/exercises/${A.id}/day-plan/${day}`, { token: therapistToken, body: { planned_rpe_types: { resistance: 5 } } });
    // pain 7 and fatigue 7 are below the limit of 8: nothing
    await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: day, pain: 7, fatigue: 7, session_rpe: { resistance: 6 } } });
    assert.equal((await alertTherapistIfNeeded(A.id, day)).sent, false);
    assert.equal(sent.length, 0);

    // pain 8 and effort 8 against a plan of 5
    await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: day, pain: 8, fatigue: 4, session_rpe: { resistance: 8 } } });
    await new Promise(r => setTimeout(r, 100));
    assert.equal(sent.length, 1, 'one push');
    assert.equal(sent[0].payload.title, 'Patient A', 'with the patient name');
    assert.match(sent[0].payload.body, /Pain 8/);
    assert.match(sent[0].payload.body, /RPE Resistance 8 \(plan 5\)/);
    assert.doesNotMatch(sent[0].payload.body, /Fatigue/);

    // sending the same day again: only a new reason alerts
    await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: day, pain: 9 } });
    await new Promise(r => setTimeout(r, 100));
    assert.equal(sent.length, 1, 'no second push for the same reasons');
    await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: day, fatigue: 9 } });
    await new Promise(r => setTimeout(r, 100));
    assert.equal(sent.length, 2);
    assert.equal(sent[1].payload.body, 'Fatigue 9');

    // an old day edited later does not alert
    await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: day - 10, pain: 10 } });
    await new Promise(r => setTimeout(r, 100));
    assert.equal(sent.length, 2);
  } finally {
    push.enabled = saved.enabled;
    push.sendToTherapist = saved.send;
  }
});

test('"Not feeling well today": one tap tells the therapist, and the day is neither done nor missed', async () => {
  const push = require('../services/push');
  const { todayKey } = require('../services/weeklySummary');
  const sent = [];
  const saved = { enabled: push.enabled, send: push.sendToTherapist };
  push.enabled = true;
  push.sendToTherapist = async (tid, payload) => { sent.push(payload); return { devices: 1, sent: 1 }; };
  try {
    const day = todayKey() + 7 * 300;          // keep clear of other tests' days
    const W = day - (day % 7);
    // the push only goes for today or yesterday, so use today for that part
    const today = todayKey();
    await addExercise(B.id, today, 'Squat');
    assert.equal((await call('POST', `/reports/${B.id}`, { token: B.token, body: { day_key: today, unwell: true } })).status, 200);
    await new Promise(r => setTimeout(r, 100));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body, 'Not feeling well today');
    assert.equal(sent[0].title, 'Patient B');
    const rep = (await call('GET', `/reports/${B.id}`, { token: therapistToken })).data.find(r => r.day_key === today);
    assert.equal(rep.unwell, true);

    // tapping again does not push again
    await call('POST', `/reports/${B.id}`, { token: B.token, body: { day_key: today, unwell: true } });
    await new Promise(r => setTimeout(r, 100));
    assert.equal(sent.length, 1);

    // other values sent later keep the mark; Undo clears it
    await call('POST', `/reports/${B.id}`, { token: B.token, body: { day_key: today, pain: 2 } });
    assert.equal((await call('GET', `/reports/${B.id}`, { token: B.token })).data.find(r => r.day_key === today).unwell, true);
    await call('POST', `/reports/${B.id}`, { token: B.token, body: { day_key: today, unwell: false } });
    assert.equal((await call('GET', `/reports/${B.id}`, { token: B.token })).data.find(r => r.day_key === today).unwell, false);
    // marked again after Undo: a new alert
    await call('POST', `/reports/${B.id}`, { token: B.token, body: { day_key: today, unwell: true } });
    await new Promise(r => setTimeout(r, 100));
    assert.equal(sent.length, 2, 'a new alert after Undo');
    assert.equal(sent[1].body, 'Not feeling well today');
    await call('POST', `/reports/${B.id}`, { token: B.token, body: { day_key: today, unwell: false } });

    // weekly ring counts as usual: "Not feeling well" alone is not done, a workout sent that day is
    await addExercise(B.id, W + 1, 'Row');
    await addExercise(B.id, W + 2, 'Walk');
    await call('POST', `/reports/${B.id}`, { token: B.token, body: { day_key: W + 1, unwell: true } });
    let ring = await call('GET', `/therapist/week?week_key=${W}`, { token: therapistToken });
    assert.deepEqual(ring.data[B.id], { planned: 2, done: 0 });
    await call('POST', `/reports/${B.id}`, { token: B.token, body: { day_key: W + 1, pain: 3, fatigue: 4, wellbeing: 6 } });
    ring = await call('GET', `/therapist/week?week_key=${W}`, { token: therapistToken });
    assert.deepEqual(ring.data[B.id], { planned: 2, done: 1 });
  } finally {
    push.enabled = saved.enabled;
    push.sendToTherapist = saved.send;
  }
});

test('daily reminder: the patient picks a time; one push on a day with a plan that is not sent yet', async () => {
  const push = require('../services/push');
  const { sendDueReminders } = require('../services/dailyReminder');
  const { todayKey } = require('../services/weeklySummary');
  const sent = [];
  const saved = { enabled: push.enabled, send: push.sendToPatient };
  push.enabled = true;
  push.sendToPatient = async (pid, payload) => { sent.push({ pid, payload }); return { devices: 1, sent: 1 }; };
  // 2027-06-01 08:10 in Israel (UTC+3 in summer)
  const at = new Date('2027-06-01T05:10:00Z');
  const day = todayKey(at);
  try {
    assert.equal((await call('GET', '/push/reminder', { token: A.token })).data.time, null, 'off until the patient picks a time');
    assert.equal((await call('PUT', '/push/reminder', { token: A.token, body: { time: '8:00' } })).status, 400);
    assert.equal((await call('PUT', '/push/reminder', { token: therapistToken, body: { time: '08:00' } })).status, 403, 'patients only');
    assert.equal((await call('PUT', '/push/reminder', { token: A.token, body: { time: '08:00' } })).status, 200);
    assert.equal((await call('GET', '/push/reminder', { token: A.token })).data.time, '08:00');
    await new Promise(r => setTimeout(r, 100));
    assert.equal(sent.length, 1, 'a short note right away when the time is saved');
    assert.equal(sent[0].payload.body, 'Exercise reminder set for 08:00 on days with exercises');
    sent.length = 0;

    // no plan that day: nothing
    await sendDueReminders(at);
    assert.equal(sent.filter(s => s.pid === A.id).length, 0);

    await addExercise(A.id, day, 'Squat');
    // before the time: nothing; more than an hour late: nothing
    await sendDueReminders(new Date('2027-06-01T04:55:00Z'));
    await sendDueReminders(new Date('2027-06-01T06:30:00Z'));
    assert.equal(sent.filter(s => s.pid === A.id).length, 0);

    await sendDueReminders(at);
    const mine = sent.filter(s => s.pid === A.id);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].payload.title, 'Time for your exercises');
    assert.equal(mine[0].payload.body, "Today's workout is waiting for you in StrongFlow");
    await sendDueReminders(new Date('2027-06-01T05:20:00Z'));
    assert.equal(sent.filter(s => s.pid === A.id).length, 1, 'once a day');

    // next day the patient already sent before the time: nothing
    await addExercise(A.id, day + 1, 'Row');
    await call('POST', `/reports/${A.id}`, { token: A.token, body: { day_key: day + 1, pain: 2 } });
    await sendDueReminders(new Date('2027-06-02T05:10:00Z'));
    assert.equal(sent.filter(s => s.pid === A.id).length, 1);

    // turned off: nothing
    await addExercise(A.id, day + 2, 'Row');
    await call('PUT', '/push/reminder', { token: A.token, body: { time: null } });
    await sendDueReminders(new Date('2027-06-03T05:10:00Z'));
    assert.equal(sent.filter(s => s.pid === A.id).length, 1);
  } finally {
    push.enabled = saved.enabled;
    push.sendToPatient = saved.send;
  }
});

test('exercise library: one exercise can have more than one type, and the types can be changed', async () => {
  const add = await call('POST', '/library', { token: therapistToken, body: { types: ['resistance', 'stretching'], name: 'Hip hinge stretch' } });
  assert.equal(add.status, 201, JSON.stringify(add.data));
  assert.deepEqual(add.data.types, ['resistance', 'stretching']);
  assert.equal(add.data.type, 'resistance', 'the first is the main type');

  // change: from Other to Stretching only
  const other = await call('POST', '/library', { token: therapistToken, body: { type: 'other', name: 'Neck roll' } });
  assert.deepEqual(other.data.types, ['other'], 'old single type still works');
  const moved = await call('PUT', `/library/${other.data.id}`, { token: therapistToken, body: { ...other.data, types: ['stretching'] } });
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.data.types, ['stretching']);

  const list = (await call('GET', '/library', { token: therapistToken })).data;
  assert.deepEqual(list.find(x => x.name === 'Hip hinge stretch').types, ['resistance', 'stretching']);
  assert.deepEqual(list.find(x => x.name === 'Neck roll').types, ['stretching']);

  // unknown types are dropped; none left is refused
  const bad = await call('POST', '/library', { token: therapistToken, body: { types: ['nope'], name: 'X' } });
  assert.equal(bad.status, 400);
  const dup = await call('POST', '/library', { token: therapistToken, body: { types: ['balance', 'balance', 'nope', 'stretching'], name: 'Single leg reach' } });
  assert.deepEqual(dup.data.types, ['balance', 'stretching']);
});
