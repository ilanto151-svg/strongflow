import { useEffect, useState } from 'react';
import api from '../../utils/api';
import { isPushSupported, subscribeThisDevice } from '../../utils/push';
import { track } from '../../utils/usage';
import Modal from '../shared/Modal';
import Icon from '../shared/Icon';

// A daily push at a time the patient picks. It only goes out on a day with a plan
// that the patient has not sent yet. Shown only where the phone can get notifications.
export default function DailyReminder() {
  const [time, setTime] = useState(undefined); // undefined = loading, null = off
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('08:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isPushSupported()) return;
    api.get('/push/reminder').then(r => setTime(r.data.time || null)).catch(() => {});
  }, []);

  if (!isPushSupported() || time === undefined) return null;

  function openSheet() {
    setDraft(time || '08:00');
    setError('');
    setOpen(true);
  }

  async function save(next) {
    setBusy(true);
    setError('');
    try {
      if (next) {
        // The reminder needs notifications on this phone
        if (Notification.permission === 'default') await Notification.requestPermission();
        if (Notification.permission !== 'granted') {
          setError('Notifications are off for StrongFlow on this phone. Turn them on in the phone settings first.');
          return;
        }
        await subscribeThisDevice(localStorage.getItem('om_token'));
      }
      await api.put('/push/reminder', { time: next });
      setTime(next);
      track('reminder_set', next ? 'on' : 'off');
      setOpen(false);
    } catch {
      setError('Could not save. Please check your internet and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="reminder-row">
        <button className="reminder-btn" onClick={openSheet}>
          <Icon name="bell" size={17} />
          {time ? <>Exercise reminder <strong>{time}</strong></> : 'Set a daily exercise reminder'}
        </button>
      </div>

      {open && (
        <Modal title="Exercise reminder" onClose={() => setOpen(false)} size="modal-sm"
          footer={<>
            {time && <button className="btn btn-ghost" disabled={busy} onClick={() => save(null)}>Turn off</button>}
            <button className="btn btn-primary" disabled={busy || !draft} onClick={() => save(draft)}>{busy ? 'Saving…' : 'Save'}</button>
          </>}>
          <p style={{ marginTop: 0 }}>A note on your phone at this time on days with exercises, so you don't forget your workout. It is not sent on a day you already sent.</p>
          <label className="form-label" htmlFor="reminder-time">Time</label>
          <input id="reminder-time" className="form-input" type="time" value={draft} onChange={e => setDraft(e.target.value)} />
          {error && <div className="unwell-error">{error}</div>}
        </Modal>
      )}
    </>
  );
}
