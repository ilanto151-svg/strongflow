// How long the exercise timers ran on a day, kept on this phone only (for the workout summary).
const KEY = 'sf_timer_ms_';

export function localDateStr(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addTimerMs(ms, day = localDateStr()) {
  if (!(ms > 0)) return;
  try {
    const now = Number(localStorage.getItem(KEY + day)) || 0;
    localStorage.setItem(KEY + day, String(Math.round(now + ms)));
  } catch { /* storage off */ }
}

export function timerMsOn(day = localDateStr()) {
  try { return Number(localStorage.getItem(KEY + day)) || 0; } catch { return 0; }
}
