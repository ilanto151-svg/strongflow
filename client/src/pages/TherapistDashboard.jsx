import { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import api from '../utils/api';
import ExercisePlan from '../components/therapist/ExercisePlan';
import PatientManager from '../components/therapist/PatientManager';
import Reports from '../components/therapist/Reports';
import ExerciseLibrary from '../components/therapist/ExerciseLibrary';
import Insights from '../components/therapist/Insights';
import { initials, currentWeekOffset } from '../utils/calendar';
import Ring from '../components/shared/Ring';
import Icon from '../components/shared/Icon';
import TherapistPushButton from '../components/therapist/TherapistPushButton';
import TodayReminders from '../components/therapist/TodayReminders';

export default function TherapistDashboard() {
  const { user, logout } = useAuth();

  const [patients,     setPatients]     = useState([]);
  const [activePatient, setActivePatient] = useState(null);
  const [view,          setView]          = useState('plan'); // plan | patients | reports | insights
  const [sidebarOpen,   setSidebarOpen]   = useState(false);
  // Phone: the patient list drops down from the top bar (the side menu opens only from ☰)
  const [pickerOpen,    setPickerOpen]    = useState(false);
  const [pickerQuery,   setPickerQuery]   = useState('');
  const [tname,           setTname]           = useState('');
  const [editingName,     setEditingName]     = useState(false);
  const [nameInput,       setNameInput]       = useState('');

  const [patientsError, setPatientsError] = useState(false);
  // This week for each patient: days with a plan, and days the patient sent
  const [week, setWeek] = useState({});
  function loadWeek() {
    api.get('/therapist/week', { params: { week_key: currentWeekOffset() * 7 } })
      .then(r => setWeek(r.data || {})).catch(() => {});
  }

  // Patients with a report the therapist has not opened yet: a dot next to the name
  const [unseen, setUnseen] = useState({});
  function loadUnseen() {
    api.get('/therapist/unseen').then(r => setUnseen(r.data || {})).catch(() => {});
  }
  // Coming back to the app: new reports and rings may have come in
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible') { loadUnseen(); loadWeek(); } };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  function loadPatients() {
    api.get('/patients').then(r => {
      setPatients(r.data);
      setPatientsError(false);
      if (r.data.length > 0) setActivePatient(a => a || r.data[0]);
    }).catch(() => setPatientsError(true));
  }

  // Load therapist name & patients on mount
  useEffect(() => {
    api.get('/therapist/me').then(r => {
      setTname(r.data.name || 'Therapist');
      setNameInput(r.data.name || '');
    }).catch(() => {});
    loadPatients();
    loadWeek();
    loadUnseen();
  }, []);

  function selectPatient(p) {
    if (unseen[p.id]) {
      setUnseen(u => { const n = { ...u }; delete n[p.id]; return n; });
      api.post(`/therapist/patients/${p.id}/seen`).catch(() => {});
    }
    setActivePatient(p);
    setView('plan');
    setSidebarOpen(false);
    setPickerOpen(false);
    setPickerQuery('');
  }

  const pickerList = patients.filter(p => !pickerQuery.trim() || p.name.toLowerCase().includes(pickerQuery.trim().toLowerCase()));

  async function saveName() {
    await api.put('/therapist/name', { name: nameInput });
    setTname(nameInput);
    setEditingName(false);
  }

  function handlePatientsChanged(pts) {
    setPatients(pts);
    if (!activePatient && pts.length > 0) setActivePatient(pts[0]);
  }

  const navItems = [
    { id: 'plan',     label: 'Exercise Plans', icon: 'plan' },
    { id: 'library',  label: 'Library', icon: 'library' },
    { id: 'patients', label: 'Manage Patients', icon: 'users' },
    { id: 'reports',  label: 'Reports', icon: 'reports' },
    { id: 'insights', label: 'Insights', icon: 'insights' },
  ];

  return (
    <div className="t-layout">
      {/* Sidebar overlay (mobile) */}
      {sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}

      {/* Sidebar */}
      <aside className={`sidebar${sidebarOpen ? ' open' : ''}`}>
        {/* Therapist header */}
        <div className="sidebar-header">
          <div className="sidebar-logo">
            <img src="/logo.png" alt="StrongFlow" style={{ height: 42, width: 42, borderRadius: 10, objectFit: 'cover' }} onError={e => { e.target.style.display='none'; }} />
            <span className="sidebar-brand">StrongFlow</span>
          </div>
          {editingName ? (
            <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
              <input className="form-input" value={nameInput} onChange={e => setNameInput(e.target.value)} style={{ fontSize: 13 }} />
              <button className="btn btn-primary" style={{ padding: '5px 10px', fontSize: 12 }} onClick={saveName} aria-label="Save name"><Icon name="check" size={15} /></button>
              <button className="btn btn-ghost" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => { setNameInput(tname); setEditingName(false); }} aria-label="Cancel"><Icon name="close" size={15} /></button>
            </div>
          ) : (
            <button className="sidebar-name-btn" onClick={() => setEditingName(true)} title="Click to edit name">
              {tname} <Icon name="edit" size={14} style={{ color: 'var(--gray-400)' }} />
            </button>
          )}

          <TherapistPushButton />
        </div>

        {/* Nav */}
        <nav className="sidebar-nav">
          {navItems.map(n => (
            <button key={n.id}
              className={`sidebar-nav-item${view === n.id ? ' active' : ''}`}
              onClick={() => { setView(n.id); setSidebarOpen(false); }}
            >
              <Icon name={n.icon} size={17} style={{ marginRight: 8 }} />{n.label}
            </button>
          ))}
        </nav>

        {/* Patient list */}
        <div className="sidebar-section-label">Patients</div>
        <div className="patient-list">
          {patientsError ? (
            <p style={{ fontSize: 13, color: 'var(--gray-400)', padding: '0 16px' }}>
              Could not load patients.{' '}
              <button className="auth-link" style={{ fontSize: 13 }} onClick={loadPatients}>Try again</button>
            </p>
          ) : patients.length === 0 && <p style={{ fontSize: 13, color: 'var(--gray-400)', padding: '0 16px' }}>No patients yet</p>}
          {patients.map(p => (
            <button key={p.id}
              className={`patient-list-item${activePatient?.id === p.id ? ' active' : ''}`}
              onClick={() => selectPatient(p)}
            >
              {week[p.id]?.planned > 0 ? (
                <div className="pt-ring">
                  <Ring value={week[p.id].done} total={week[p.id].planned} size={40} stroke={5} color="var(--c-lime)"
                    label={`${p.name}: ${week[p.id].done} of ${week[p.id].planned} workouts this week`}>
                    <span className="pt-ring-txt">{initials(p.name)}</span>
                  </Ring>
                </div>
              ) : (
                <div className="pt-avatar">{initials(p.name)}</div>
              )}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {unseen[p.id] && <span className="pt-new" role="img" aria-label="New report" />}{p.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--gray-400)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.diagnosis || p.phone}</div>
              </div>
              {week[p.id]?.planned > 0 && <span className="pt-week">{week[p.id].done}/{week[p.id].planned}</span>}
              {p.status !== 'active' && <span className="status-badge status-inactive" style={{ marginLeft: week[p.id]?.planned > 0 ? 6 : 'auto', flexShrink: 0 }}>Inactive</span>}
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="sidebar-footer">
          <button className="btn btn-ghost" style={{ width: '100%', justifyContent: 'center' }} onClick={logout}>
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main */}
      <main className="t-main">
        {/* Mobile header */}
        <div className="t-mobile-header">
          <button className="icon-btn" aria-label="Open menu" onClick={() => setSidebarOpen(true)}><Icon name="menu" /></button>
          {activePatient ? (
            <button className={`t-mh-patient${pickerOpen ? ' open' : ''}`} onClick={() => setPickerOpen(o => !o)}
              aria-expanded={pickerOpen}
              aria-label={`Patient: ${activePatient.name}. Tap to choose another patient`}>
              <span className="pt-avatar t-mh-avatar">{initials(activePatient.name)}</span>
              <span className="t-mh-name" dir="auto">{activePatient.name}</span>
              <Icon name="chevronDown" size={16} style={pickerOpen ? { transform: 'rotate(180deg)' } : undefined} />
              {Object.keys(unseen).some(id => id !== String(activePatient.id)) && (
                <span className="pt-new t-mh-new" role="img" aria-label="Another patient has a new report" />
              )}
            </button>
          ) : (
            <span style={{ fontWeight: 700 }}>StrongFlow</span>
          )}
          <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={logout}><Icon name="power" /></button>
            {pickerOpen && (
            <>
              <div className="t-picker-overlay" onClick={() => setPickerOpen(false)} />
              <div className="t-picker" role="dialog" aria-label="Choose a patient">
                {patients.length > 6 && (
                  <div className="lib-search t-picker-search">
                    <Icon name="search" size={17} style={{ color: 'var(--gray-400)' }} />
                    <input value={pickerQuery} onChange={e => setPickerQuery(e.target.value)} placeholder="Search patients" aria-label="Search patients" />
                  </div>
                )}
                <div className="t-picker-list">
                  {pickerList.map(p => (
                    <button key={p.id} className={`t-picker-item${activePatient?.id === p.id ? ' active' : ''}${p.status !== 'active' ? ' inactive' : ''}`}
                      onClick={() => selectPatient(p)}>
                      {week[p.id]?.planned > 0 ? (
                        <div className="pt-ring">
                          <Ring value={week[p.id].done} total={week[p.id].planned} size={40} stroke={5} color="var(--c-lime)"
                            label={`${p.name}: ${week[p.id].done} of ${week[p.id].planned} workouts this week`}>
                            <span className="pt-ring-txt">{initials(p.name)}</span>
                          </Ring>
                        </div>
                      ) : (
                        <div className="pt-avatar">{initials(p.name)}</div>
                      )}
                      <span className="t-picker-name" dir="auto">{p.name}</span>
                      {unseen[p.id] && <span className="pt-new" role="img" aria-label="New report" />}
                    </button>
                  ))}
                  {pickerList.length === 0 && <p style={{ fontSize: 13, color: 'var(--gray-400)', padding: '8px 12px' }}>No patients match.</p>}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="t-content">
          {view === 'plan' && (
            <TodayReminders patients={patients} activePatientId={activePatient?.id}
              onOpen={selectPatient} refreshKey={activePatient?.id} />
          )}
          {view === 'plan'     && <ExercisePlan patient={activePatient} />}
          {view === 'patients' && <PatientManager onPatientsChanged={handlePatientsChanged} />}
          {view === 'reports'  && <Reports patient={activePatient} />}
          {view === 'insights' && <Insights />}
          {view === 'library'  && <ExerciseLibrary />}
        </div>
      </main>
    </div>
  );
}
