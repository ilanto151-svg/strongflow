// Distance and speed for walking / running, worked out on the phone.
// Only the totals (km, minutes, km/h) are ever saved or sent; the route itself is not kept.

const R_KM = 6371;
export const MAX_ACCURACY_M = 35;  // fixes less exact than this are skipped (weak GPS)
const MAX_KMH = 30;                // a jump faster than this is a GPS error, not the patient
const MIN_STEP_M = 4;              // smaller moves are GPS jitter while standing

export function haversineKm(a, b) {
  const rad = d => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.sqrt(h));
}

export function startTrack() {
  return { km: 0, ms: 0, last: null, lastT: null, good: 0, weak: 0 };
}

// Add one GPS fix: { lat, lon, accuracy (m), t (ms) }. Returns the new state.
export function addFix(state, fix) {
  if (!fix || !Number.isFinite(fix.lat) || !Number.isFinite(fix.lon)) return state;
  if (!(fix.accuracy <= MAX_ACCURACY_M)) return { ...state, weak: state.weak + 1 };
  if (!state.last) return { ...state, last: fix, lastT: fix.t, good: state.good + 1 };
  const km = haversineKm(state.last, fix);
  const hours = (fix.t - state.last.t) / 3600000;
  if (hours <= 0) return state;
  if (km / hours > MAX_KMH) return { ...state, weak: state.weak + 1 };
  // Time counts while the screen is on, also when standing still
  const ms = state.ms + Math.max(0, fix.t - state.lastT);
  if (km * 1000 < MIN_STEP_M) return { ...state, ms, lastT: fix.t, good: state.good + 1 };
  return { ...state, km: state.km + km, ms, last: fix, lastT: fix.t, good: state.good + 1 };
}

// After the screen was off, start again from the next fix (the gap is not guessed).
export function resumeTrack(state) {
  return { ...state, last: null, lastT: null };
}

export function speedKmh(km, minutes) {
  const k = Number(km), m = Number(minutes);
  if (!(k > 0) || !(m > 0)) return null;
  return Math.round((k / (m / 60)) * 10) / 10;
}

export const round2 = n => Math.round(Number(n) * 100) / 100;

// One line for the therapist: "2.4 km · 30 min · 4.8 km/h · GPS"
export function distanceLine(d) {
  if (!d || !(Number(d.km) > 0)) return '';
  const best = k => ((d.best || []).includes(k) ? ' (best)' : '');
  return [
    `${d.km} km${best('distance')}`,
    d.min ? `${d.min} min${best('time')}` : null,
    d.kmh ? `${d.kmh} km/h${best('speed')}` : null,
    d.source === 'gps' ? 'GPS' : 'typed by patient',
  ].filter(Boolean).join(' · ');
}

// "Fill in any two": d = { km, min, kmh } as typed text, last = the two fields typed last.
// The third field is worked out from those two; the typed ones stay as typed.
export function solveDistance(d, last) {
  const n = k => (Number(d[k]) > 0 ? Number(d[k]) : null);
  const [a, b] = last;
  const has = k => (k === a || k === b) && n(k) != null;
  const out = { ...d };
  if (has('km') && has('min')) out.kmh = String(speedKmh(n('km'), n('min')));
  else if (has('km') && has('kmh')) out.min = String(Math.round((n('km') / n('kmh')) * 60));
  else if (has('min') && has('kmh')) out.km = String(round2(n('kmh') * n('min') / 60));
  return out;
}
