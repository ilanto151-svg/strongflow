// Records how patients use the app, so the therapist can see it in the weekly summary.
// Each record is only: a fixed action name, an optional fixed detail word, an optional
// number of seconds and the time. Never free text, never what the patient typed.
// Records wait on the phone (also offline) and are sent in small batches.
const QUEUE_KEY = 'sf_usage_queue';
const NOTIF_KEY = 'sf_usage_notif_state';
const MAX_QUEUE = 300;
const BATCH = 50;

let enabled = false;
let visibleSince = null;
let flushTimer = null;
let sending = false;

function readQueue() {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch { return []; }
}
function writeQueue(q) {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE))); } catch { /* storage full: skip */ }
}

function newId() {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch { /* older browser */ }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function track(action, detail = null, secs = null) {
  if (!enabled) return;
  const q = readQueue();
  // i: a random id, so a batch that is sent twice (the answer was lost) counts once.
  q.push({ i: newId(), a: action, d: detail, s: secs, t: new Date().toISOString() });
  writeQueue(q);
  if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; flush(); }, 15000);
}

// onHide: the app is leaving the screen, so ask the browser to finish sending
// even if the page is frozen (keepalive). Some browsers refuse keepalive for a
// request to another site (the API is on another host than the app); then the
// records stay on the phone and go with the next normal send.
export async function flush({ onHide = false } = {}) {
  if (!enabled || sending || !navigator.onLine) return;
  const token = localStorage.getItem('om_token');
  const q = readQueue();
  if (!token || !q.length) return;
  const batch = q.slice(0, BATCH);
  sending = true;
  try {
    const res = await fetch(`${import.meta.env.VITE_API_URL}/api/usage`, {
      method: 'POST',
      keepalive: onHide,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ events: batch }),
    });
    // Sent, or refused for good (bad record / not a patient): drop them either way.
    if (res.ok || res.status === 400 || res.status === 403) {
      writeQueue(readQueue().slice(batch.length));
      if (res.ok && readQueue().length) setTimeout(flush, 1000);
    }
  } catch { /* no network: try again later */ } finally {
    sending = false;
  }
}

function isInstalled() {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  } catch { return false; }
}

function noteNotificationState() {
  if (!('Notification' in window)) return;
  const state = Notification.permission; // granted | denied | default
  if (localStorage.getItem(NOTIF_KEY) === state) return;
  localStorage.setItem(NOTIF_KEY, state);
  track('notif_state', state);
}

function onVisibility() {
  if (document.visibilityState === 'hidden') {
    if (visibleSince) track('app_hide', null, Math.round((Date.now() - visibleSince) / 1000));
    visibleSince = null;
    flush({ onHide: true });
  } else {
    visibleSince = Date.now();
    track('app_show');
    noteNotificationState();
  }
}

// Start recording for a signed-in patient. Returns a stop function.
export function startUsage() {
  if (enabled) return () => {};
  enabled = true;
  visibleSince = Date.now();
  const fromPush = new URLSearchParams(window.location.search).get('from') === 'push';
  track('app_open', fromPush ? 'push' : (isInstalled() ? 'installed' : 'browser'));
  noteNotificationState();
  flush();
  document.addEventListener('visibilitychange', onVisibility);
  const every = setInterval(flush, 60000);
  window.addEventListener('online', flush);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', flush);
    clearInterval(every);
    enabled = false;
  };
}

// Sign out: drop what is waiting, so the next person on this phone starts clean.
export function clearUsage() {
  enabled = false;
  try { localStorage.removeItem(QUEUE_KEY); } catch { /* ignore */ }
}
