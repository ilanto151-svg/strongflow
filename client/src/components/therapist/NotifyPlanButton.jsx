import Icon from '../shared/Icon';
import { useEffect, useState } from 'react';
import api from '../../utils/api';
import { ConfirmModal } from '../shared/Modal';

// Therapist button: tells the patient "your plan was updated". Nothing is sent until it is pressed.
export default function NotifyPlanButton({ patient }) {
  const [status, setStatus] = useState(null); // { pushEnabled, devices }
  const [busy, setBusy]     = useState(false);
  const [result, setResult] = useState('');
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    setStatus(null); setResult('');
    if (!patient?.id) return;
    api.get(`/push/status/${patient.id}`).then(r => setStatus(r.data)).catch(() => {});
  }, [patient?.id]);

  async function notify() {
    setAsking(false);
    setBusy(true); setResult('');
    try {
      const { data } = await api.post(`/push/notify/${patient.id}`);
      api.get(`/push/status/${patient.id}`).then(r => setStatus(r.data)).catch(() => {}); // devices that are gone were removed
      if (!data.pushEnabled)      setResult('Notifications are not set up on the server. The patient will see a message next time they open the app.');
      else if (data.devices === 0) setResult("Patient hasn't turned on notifications. They'll see a message next time they open the app.");
      else                         setResult(`✓ Sent to ${data.sent} of ${data.devices} device${data.devices !== 1 ? 's' : ''}. The app will also show a message.`);
    } catch {
      setResult('Could not send. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!patient) return null;
  const devices = status?.devices ?? null;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
      <button className="btn btn-primary" onClick={() => setAsking(true)} disabled={busy}>
        <Icon name="bell" size={16} /> {busy ? 'Sending…' : 'Notify patient: plan updated'}
      </button>
      <span style={{ fontSize: 12, color: 'var(--gray-500)' }}>
        {result || (devices === null ? '' : devices > 0
          ? `Notifications on: ${devices} device${devices !== 1 ? 's' : ''}`
          : 'Notifications not turned on by patient')}
      </span>
      {asking && (
        <ConfirmModal
          title="Notify patient"
          message={`Send "Your exercise plan was updated" to ${patient.name}?`}
          confirmLabel="Send"
          tone="primary"
          onConfirm={notify}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  );
}
