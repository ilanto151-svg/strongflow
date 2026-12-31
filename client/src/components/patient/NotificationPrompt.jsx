import { useEffect, useState } from 'react';
import { isPushSupported, getPublicKey, subscribeThisDevice } from '../../utils/push';
import { track } from '../../utils/usage';
import Icon from '../shared/Icon';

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
      <span className="pwa-icon"><Icon name="bell" size={20} /></span>
      <div className="pwa-text">
        <strong>Plan updates</strong>
        <div className="pwa-sub">Get a note when your plan changes</div>
      </div>
      <button className="btn btn-primary" onClick={turnOn} disabled={busy}>Turn on</button>
      <button className="pwa-close" aria-label="Not now" onClick={notNow} disabled={busy}><Icon name="close" size={16} /></button>
    </div>
  );
}
