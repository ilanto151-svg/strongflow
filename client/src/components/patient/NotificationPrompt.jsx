import { useEffect, useState } from 'react';
import { isPushSupported, getPublicKey, subscribeThisDevice } from '../../utils/push';
import { track } from '../../utils/usage';

// Asks the patient once to allow notifications, with a short explanation first.
// On iPhone this only appears in the app opened from the home-screen icon (Safari has no push otherwise).
const DISMISS_KEY = 'sf_push_prompt_dismissed';

export default function NotificationPrompt() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isPushSupported()) return;
    const token = localStorage.getItem('om_token');
    if (Notification.permission === 'granted') {
      // Already allowed on this phone: make sure the server knows this device (e.g. after signing in again).
      subscribeThisDevice(token).catch(() => {});
      return;
    }
    if (Notification.permission !== 'default' || localStorage.getItem(DISMISS_KEY) === '1') return;
    getPublicKey(token).then(key => { if (key) setShow(true); }).catch(() => {});
  }, []);

  if (!show) return null;

  async function turnOn() {
    setBusy(true);
    try {
      const result = await Notification.requestPermission();
      track('notif_prompt', result);
      if (result === 'granted') await subscribeThisDevice(localStorage.getItem('om_token'));
    } catch { /* ignore */ }
    localStorage.setItem(DISMISS_KEY, '1'); // ask only once
    setShow(false);
  }

  function notNow() {
    track('notif_prompt', 'not_now');
    localStorage.setItem(DISMISS_KEY, '1');
    setShow(false);
  }

  return (
    <div className="pwa-banner">
      <span style={{ fontSize: 22 }}>🔔</span>
      <div style={{ flex: 1 }}>
        <strong>Get notified when your plan changes</strong>
        <div style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 2 }}>
          Your therapist can send you a short notification when your exercise plan is updated. No other details are sent.
        </div>
      </div>
      <button className="btn btn-primary" style={{ fontSize: 13 }} onClick={turnOn} disabled={busy}>Turn on</button>
      <button className="btn btn-ghost" style={{ fontSize: 13 }} onClick={notNow} disabled={busy}>Not now</button>
    </div>
  );
}
