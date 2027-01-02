import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import api from '../utils/api';
import TodayView   from '../components/patient/TodayView';
import PlanView    from '../components/patient/PlanView';
import ProgressView from '../components/patient/ProgressView';
import InstallHint from '../components/patient/InstallHint';
import NotificationPrompt from '../components/patient/NotificationPrompt';
import PlanUpdatedBanner from '../components/patient/PlanUpdatedBanner';
import ExerciseTimer from '../components/patient/ExerciseTimer';
import { savePatientData, loadPatientData, isNetworkError } from '../utils/offlineCache';
import { flushOutbox, waitingCount } from '../utils/outbox';
import Icon from '../components/shared/Icon';
import { ConfirmModal } from '../components/shared/Modal';
import { startUsage, track } from '../utils/usage';
import { PageLoading } from '../components/shared/Loading';

const TABS = [
  { id: 'today',    label: 'Today',     icon: 'today' },
  { id: 'plan',     label: 'Plan',      icon: 'calendar' },
  { id: 'progress', label: 'Progress',  icon: 'progress' },
];

// Download the plan's photos once in the background, so the phone keeps them
// (the app's photo cache) and they also show without internet.
function warmExercisePhotos(exercises) {
  if (!('caches' in window) || !navigator.onLine) return;
  const links = [...new Set((exercises || []).map(e => e.img_data).filter(v => /\/api\/img\/[a-f0-9]{64}$/.test(v || '')))];
  caches.open('sf-exercise-images').then(async cache => {
    for (const url of links) {
      if (await cache.match(url)) continue;
      try {
        const res = await fetch(url, { mode: 'cors' });
        if (res.ok) await cache.put(url, res);
      } catch { /* no room or no network: the photo just downloads again later */ }
    }
  }).catch(() => {});
}

export default function PatientDashboard() {
  const { user, logout } = useAuth();
  const [tab,       setTab]       = useState('today');
  const [askSignOut, setAskSignOut] = useState(false);
  const [exercises, setExercises] = useState([]);
  const [patient,   setPatient]   = useState(null);
  const [reports,   setReports]   = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [offlineSince, setOfflineSince] = useState(null); // set when showing the saved copy
  const [timer,     setTimer]     = useState(null);   // exercise / rest timer, kept while switching tabs

  const load = useCallback(() => {
    if (!user?.patientId) return;
    setLoading(true);
    Promise.all([
      api.get(`/patients/${user.patientId}`),
      api.get(`/exercises/${user.patientId}`),
      api.get(`/reports/${user.patientId}`),
    ])
      .then(([pRes, eRes, rRes]) => {
        setPatient(pRes.data);
        setExercises(eRes.data);
        setReports(rRes.data);
        setOfflineSince(null);
        savePatientData(user.patientId, { patient: pRes.data, exercises: eRes.data, reports: rRes.data });
        warmExercisePhotos(eRes.data);
      })
      .catch(async err => {
        console.error(err);
        if (!isNetworkError(err)) return;
        // No network: show the last plan saved on this phone, if there is one.
        const saved = await loadPatientData(user.patientId);
        if (!saved) return;
        setPatient(saved.patient);
        setExercises(saved.exercises || []);
        setReports(saved.reports || []);
        setOfflineSince(saved.savedAt);
        track('offline_view');
      })
      .finally(() => setLoading(false));
  }, [user]);

  useEffect(load, [load]);

  // Reports saved on the phone with no internet go out by themselves once it is back
  useEffect(() => {
    if (!user?.patientId) return undefined;
    let busy = false;
    const send = async () => {
      if (busy || !waitingCount(user.patientId) || navigator.onLine === false) return;
      busy = true;
      try {
        const sent = await flushOutbox((url, body) => api.post(url, body));
        if (sent) {
          track('outbox_sent', String(sent));
          api.get(`/reports/${user.patientId}`).then(r => setReports(r.data)).catch(() => {});
        }
      } finally { busy = false; }
    };
    send();
    const onVis = () => { if (document.visibilityState === 'visible') send(); };
    window.addEventListener('online', send);
    document.addEventListener('visibilitychange', onVis);
    const every = setInterval(send, 60000);
    return () => {
      window.removeEventListener('online', send);
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(every);
    };
  }, [user?.patientId]);
  useEffect(() => (user?.patientId ? startUsage() : undefined), [user?.patientId]);

  function openTab(id) {
    if (id !== tab) track('tab', id);
    setTab(id);
  }
  function startTimer(t) {
    track('timer_start', t?.queue ? 'sets' : 'single');
    setTimer(t);
  }
  function nextTimer(t) {
    track('timer_next');
    setTimer(t);
  }

  if (loading) return <PageLoading text="Loading your program" />;

  if (!patient) return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: 16 }}>
      <div className="empty-icon"><Icon name="alert" size={30} /></div>
      <div className="empty-title">Your program did not load</div>
      <p style={{ color: 'var(--gray-500)', textAlign: 'center', padding: '0 24px' }}>Please sign out and sign in again.</p>
      <button className="btn btn-ghost" onClick={logout}>Sign Out</button>
    </div>
  );

  return (
    <div className="p-portal">
      {/* Desktop top nav */}
      <header className="p-nav">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 4px', fontWeight: 700, fontSize: 17, color: 'var(--blue)', marginRight: 16 }}>
          <img src="/logo.png" alt="StrongFlow" style={{ height: 36, width: 36, borderRadius: 8, objectFit: 'cover' }} onError={e => { e.target.style.display='none'; }} /> StrongFlow
        </div>
        {TABS.map(t => (
          <button key={t.id} className={`p-nav-btn${tab === t.id ? ' active' : ''}`} onClick={() => openTab(t.id)}>
            <Icon name={t.icon} size={17} /> {t.label}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <button className="btn btn-ghost" style={{ fontSize: 13 }} onClick={logout}>Sign Out</button>
      </header>

      {/* Main content */}
      <div className="p-main">
        {offlineSince && (
          <div className="pwa-banner pwa-banner-offline">
            <span className="pwa-icon"><Icon name="wifiOff" size={20} /></span>
            <div className="pwa-text">
              <strong>You're offline</strong>
              <div className="pwa-sub">Plan saved on {new Date(offlineSince).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</div>
            </div>
            <button className="btn btn-ghost" onClick={load}>Try again</button>
          </div>
        )}
        <PlanUpdatedBanner onPlanUpdated={load} />
        <InstallHint />
        <NotificationPrompt />
        {tab === 'today'    && <TodayView    patient={patient} exercises={exercises} reports={reports} reload={load} onStartTimer={startTimer} />}
        {tab === 'plan'     && <PlanView     exercises={exercises} />}
        {tab === 'progress' && <ProgressView patient={patient} />}
        {timer && <div style={{ height: 230 }} aria-hidden="true" />}
      </div>

      {timer && <ExerciseTimer key={timer.id} timer={timer} onClose={() => setTimer(null)} onNext={nextTimer} />}

      {/* Mobile bottom nav */}
      <nav className="btm-nav">
        {TABS.map(t => (
          <button key={t.id} className={`btm-tab${tab === t.id ? ' active' : ''}`} onClick={() => openTab(t.id)}>
            <span className="btm-icon"><Icon name={t.icon} size={22} /></span>
            <span className="btm-label">{t.label}</span>
          </button>
        ))}
        <button className="btm-tab" onClick={() => setAskSignOut(true)}>
          <span className="btm-icon"><Icon name="power" size={22} /></span>
          <span className="btm-label">Sign out</span>
        </button>
      </nav>

      {askSignOut && (
        <ConfirmModal
          title="Sign out"
          message="Sign out of StrongFlow?"
          confirmLabel="Sign out"
          tone="primary"
          onConfirm={() => { setAskSignOut(false); logout(); }}
          onClose={() => setAskSignOut(false)}
        />
      )}
    </div>
  );
}
