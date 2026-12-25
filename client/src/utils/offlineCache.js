// Keeps ONE patient's last-loaded plan on the device, so it can be read without network.
// - Only the logged-in patient's own data is stored (never the therapist side).
// - Everything is deleted on Sign Out and on an expired login (401),
//   so the next person on a shared phone never sees it.
// Uses the browser's Cache Storage; if it is unavailable, every function quietly does nothing.

const CACHE_NAME = 'sf-patient-offline-v1';
const USER_KEY = '/__offline__/user';
const DATA_KEY = '/__offline__/patient-data';

const hasCaches = () => typeof window !== 'undefined' && 'caches' in window;

async function put(key, value) {
  if (!hasCaches()) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(key, new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } }));
  } catch { /* storage full or blocked: offline copy is optional */ }
}

async function get(key) {
  if (!hasCaches()) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const res = await cache.match(key);
    return res ? await res.json() : null;
  } catch { return null; }
}

// Patient account only; therapist logins are never stored.
export function saveOfflineUser(user) {
  if (user?.role !== 'patient') return Promise.resolve();
  return put(USER_KEY, user);
}

export function loadOfflineUser() {
  return get(USER_KEY);
}

export function savePatientData(patientId, data) {
  return put(DATA_KEY, { patientId, savedAt: new Date().toISOString(), ...data });
}

export async function loadPatientData(patientId) {
  const d = await get(DATA_KEY);
  return d && String(d.patientId) === String(patientId) ? d : null;
}

export async function clearOfflineData() {
  if (!hasCaches()) return;
  try { await caches.delete(CACHE_NAME); } catch { /* ignore */ }
}

// No answer from the server at all (no network), as opposed to an error reply.
export const isNetworkError = err => !!err && !err.response;
