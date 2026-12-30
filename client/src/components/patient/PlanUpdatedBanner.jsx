import { useEffect, useState, useCallback } from 'react';
import api from '../../utils/api';
import { track } from '../../utils/usage';

// Shown at the top when the therapist pressed "plan updated" and the patient hasn't closed it yet.
// Works for every patient, also those who didn't turn on notifications.
export default function PlanUpdatedBanner({ onPlanUpdated }) {
  const [unseen, setUnseen] = useState(false);

  const check = useCallback(() => {
    api.get('/push/plan-status').then(r => setUnseen(!!r.data.unseen)).catch(() => {});
  }, []);

  useEffect(() => {
    check();
    // A tapped notification while the app is open: reload the plan and show the message.
    const onMessage = e => {
      if (e.data?.type === 'plan-updated') { track('push_tap'); onPlanUpdated?.(); check(); }
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, [check, onPlanUpdated]);

  if (!unseen) return null;

  function dismiss() {
    track('plan_banner_ok');
    setUnseen(false);
    api.post('/push/plan-seen').catch(() => {});
  }

  return (
    <div className="pwa-banner pwa-banner-plan">
      <span style={{ fontSize: 22 }}>📋</span>
      <div style={{ flex: 1 }}><strong>Your exercise plan was updated.</strong></div>
      <button className="btn btn-primary" style={{ fontSize: 13 }} onClick={dismiss}>OK</button>
    </div>
  );
}
