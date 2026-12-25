// Phone notifications for patients ("your plan was updated").
// Uses plain fetch with the token passed in, so it also works during Sign Out.
const API = import.meta.env.VITE_API_URL + '/api';

const authHeaders = token => ({ 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) });

export const isPushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const notificationPermission = () => (isPushSupported() ? Notification.permission : 'unsupported');

function keyToBytes(base64url) {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export async function getPublicKey(token) {
  const r = await fetch(`${API}/push/public-key`, { headers: authHeaders(token) });
  if (!r.ok) return null;
  return (await r.json()).key || null;
}

// Subscribe this phone and save it on the server. Call only after permission is 'granted'.
export async function subscribeThisDevice(token) {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  const key = await getPublicKey(token);
  if (!key) return false;
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key) });
  const r = await fetch(`${API}/push/subscribe`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ subscription: sub.toJSON() }) });
  return r.ok;
}

// On Sign Out (and expired login): stop notifications on this phone so the next person doesn't get them.
// Best effort, never blocks signing out.
export async function dropThisDevice(token) {
  try {
    if (!isPushSupported()) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (!sub) return;
    if (token) {
      await fetch(`${API}/push/unsubscribe`, { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
    }
    await sub.unsubscribe();
  } catch { /* ignore */ }
}
