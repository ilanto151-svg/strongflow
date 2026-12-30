import Icon from '../shared/Icon';
import { useEffect, useState } from 'react';
import { isPushSupported, subscribeThisDevice, getPublicKey } from '../../utils/push';

const API = import.meta.env.VITE_API_URL + '/api';

// Lets the therapist get phone notifications on this device (e.g. "a patient forgot their code").
export default function TherapistPushButton() {
  const [state, setState] = useState('checking'); // checking | on | off | unsupported | blocked | busy

  async function check() {
    if (!isPushSupported()) return setState('unsupported');
    if (Notification.permission === 'denied') return setState('blocked');
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg && await reg.pushManager.getSubscription();
      const r = await fetch(`${API}/push/therapist/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('om_token')}` },
        body: JSON.stringify({ endpoint: sub?.endpoint || '' }),
      });
      const d = await r.json();
      if (d.pushEnabled && Notification.permission === 'granted' && !d.thisDevice) {
        // This phone already allowed alerts (e.g. after signing in again): reconnect it quietly.
        const ok = await subscribeThisDevice(localStorage.getItem('om_token')).catch(() => false);
        return setState(ok ? 'on' : 'off');
      }
      setState(d.pushEnabled && d.thisDevice && Notification.permission === 'granted' ? 'on' : 'off');
    } catch { setState('off'); }
  }

  useEffect(() => { check(); }, []);

  async function turnOn() {
    setState('busy');
    try {
      const token = localStorage.getItem('om_token');
      if (!(await getPublicKey(token))) { setState('off'); return setState('noserver'); }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return setState(perm === 'denied' ? 'blocked' : 'off');
      const ok = await subscribeThisDevice(token);
      setState(ok ? 'on' : 'off');
    } catch { setState('off'); }
  }

  const label = {
    checking: '…',
    on: 'Alerts on this phone: on',
    off: 'Turn on alerts on this phone',
    busy: 'Turning on…',
    blocked: 'Alerts blocked in phone settings',
    unsupported: 'Alerts need the app on the home screen',
    noserver: 'Alerts are not set up on the server',
  }[state];

  return (
    <button className="sidebar-name-btn" style={{ fontSize: 12, opacity: 0.8 }}
      onClick={state === 'off' ? turnOn : undefined}
      title="Get a notification on this phone when a patient forgets their code">
      <Icon name={state === 'on' || state === 'busy' || state === 'checking' ? 'bell' : 'bellOff'} size={15} style={{ marginRight: 6 }} />{label}
    </button>
  );
}
