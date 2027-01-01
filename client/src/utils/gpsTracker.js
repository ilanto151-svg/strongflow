// One GPS measurement at a time for the patient's walk or run, shared by the aerobic card
// and the timer, so the timer can start, pause and stop it together with the workout.
// Only in memory while measuring; the card saves just km, minutes and km/h at the end.
import { startTrack, addFix, resumeTrack, speedKmh } from './distance';
import { requestWakeLock, releaseWakeLock } from './timerAlerts';

let state = null;   // { key, track, paused, error, startedAt }
let watchId = null;
let lock = null;
const listeners = new Set();
const savers = new Map();  // key -> function(track) that saves the result on the card

export const gpsSupported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;

// The patient's switch "Measure distance with GPS" (on unless they turned it off on this phone)
const PREF = 'sf_gps_on';
export function gpsWanted() {
  try { return localStorage.getItem(PREF) !== '0'; } catch { return true; }
}
export function setGpsWanted(on) {
  try { localStorage.setItem(PREF, on ? '1' : '0'); } catch { /* ignore */ }
}

function emit() {
  const view = state && {
    key: state.key,
    km: state.track.km,
    ms: state.track.ms,
    kmh: speedKmh(state.track.km, state.track.ms / 60000),
    paused: state.paused,
    error: state.error,
    weak: (state.track.good === 0 && Date.now() - state.startedAt > 20000) || state.track.weak > state.track.good,
  };
  listeners.forEach(fn => fn(view));
}

function watch() {
  watchId = navigator.geolocation.watchPosition(
    pos => {
      if (!state || state.paused) return;
      state.track = addFix(state.track, {
        lat: pos.coords.latitude, lon: pos.coords.longitude,
        accuracy: pos.coords.accuracy, t: pos.timestamp || Date.now(),
      });
      state.error = '';
      emit();
    },
    err => {
      if (!state) return;
      state.error = err.code === 1 ? 'denied' : 'no-signal';
      if (err.code === 1) { stopGps(); return; }
      emit();
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
  );
}

function unwatch() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
}

export async function startGps(key, { keepScreenOn = true } = {}) {
  if (!gpsSupported()) return false;
  if (state) stopGps();
  state = { key, track: startTrack(), paused: false, error: '', startedAt: Date.now() };
  emit();
  watch();
  if (keepScreenOn) lock = await requestWakeLock();
  return true;
}

export function pauseGps() {
  if (!state || state.paused) return;
  state.paused = true;
  unwatch();
  emit();
}

export function resumeGps() {
  if (!state || !state.paused) return;
  state.paused = false;
  state.track = resumeTrack(state.track);  // the paused time and distance are not counted
  watch();
  emit();
}

// Ends the measurement; the card for this key saves what was measured (if anything).
// timerMs = how long the workout timer ran, so distance and speed use the timer's one clock.
export function stopGps(timerMs) {
  if (!state) return;
  const { key, error } = state;
  const track = Number(timerMs) > 0 ? { ...state.track, ms: timerMs } : state.track;
  unwatch();
  releaseWakeLock(lock);
  lock = null;
  state = null;
  const save = savers.get(key);
  if (save && track.km > 0.01) save(track);
  listeners.forEach(fn => fn(null));
  if (error === 'denied') listeners.forEach(fn => fn({ key, denied: true }));
}

export function isMeasuring(key) { return !!state && (key == null || state.key === key); }

export function subscribeGps(fn) {
  listeners.add(fn);
  fn(null);
  if (state) emit();
  return () => listeners.delete(fn);
}

export function registerGpsSaver(key, fn) {
  savers.set(key, fn);
  return () => { if (savers.get(key) === fn) savers.delete(key); };
}

// Screen off or another app: the phone stops GPS, so the gap is left out, not guessed
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', async () => {
    if (!state || state.paused) return;
    if (document.visibilityState === 'visible') {
      state.track = resumeTrack(state.track);
      state.screenWasOff = true;
      emit();
      lock = await requestWakeLock();
    }
  });
}

// For a redraw every few seconds (weak-signal note)
setInterval(() => { if (state) emit(); }, 5000);
