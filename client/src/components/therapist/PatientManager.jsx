import { useState, useEffect } from 'react';
import api from '../../utils/api';
import PatientModal from './PatientModal';
import MedicalCalendar from './MedicalCalendar';
import { ConfirmModal } from '../shared/Modal';
import { initials } from '../../utils/calendar';
import Icon from '../shared/Icon';
import { runWithRetry } from '../../utils/saveGuard';
import Loading from '../shared/Loading';

export default function PatientManager({ onPatientsChanged }) {
  const [patients,          setPatients]          = useState([]);
  const [loading,           setLoading]           = useState(true);
  const [showAdd,           setShowAdd]           = useState(false);
  const [editing,           setEditing]           = useState(null);
  const [deleting,          setDeleting]          = useState(null);
  const [calendarPatient,   setCalendarPatient]   = useState(null);
  const [resettingPin,      setResettingPin]      = useState(null);
  const [loadError,         setLoadError]         = useState(false);

  function load() {
    setLoading(true);
    api.get('/patients')
      .then(r => { setPatients(r.data); setLoadError(false); onPatientsChanged?.(r.data); })
      .catch(err => { console.error(err); setLoadError(true); })
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  async function addPatient(form) {
    if (!(await runWithRetry(() => api.post('/patients', form), 'add the patient'))) return;
    load();
    setShowAdd(false);
  }

  async function editPatient(form) {
    if (!(await runWithRetry(() => api.put(`/patients/${editing.id}`, form), 'save the patient'))) return;
    load();
    setEditing(null);
  }

  async function resetPin() {
    const ok = await runWithRetry(() => api.post(`/patients/${resettingPin.id}/reset-pin`), 'reset the code');
    setResettingPin(null);
    if (ok) load();
  }

  async function deletePatient() {
    const ok = await runWithRetry(() => api.delete(`/patients/${deleting.id}`), 'delete the patient');
    setDeleting(null);
    if (ok) load();
  }

  function dobToAge(dob) {
    if (!dob) return '—';
    const diff = Date.now() - new Date(dob).getTime();
    return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700 }}>Manage Patients</h2>
        <button className="btn btn-primary" onClick={() => setShowAdd(true)}>+ Add Patient</button>
      </div>

      {loading ? (
        <Loading variant="list" label="Loading patients" />
      ) : loadError ? (
        <div className="empty">
          <div className="empty-icon"><Icon name="alert" size={36} /></div>
          <div>Could not load your patients. Please check your internet connection.</div>
          <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={load}>Try again</button>
        </div>
      ) : patients.length === 0 ? (
        <div className="empty">
          <div className="empty-icon"><Icon name="user" size={36} /></div>
          <div>No patients yet.</div>
          <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => setShowAdd(true)}>Add First Patient</button>
        </div>
      ) : (
        <div style={{ background: 'var(--c-card)', borderRadius: 16, border: '1px solid var(--gray-200)', overflow: 'hidden', boxShadow: 'var(--shadow)' }}>
          <table className="pm-table">
            <thead>
              <tr>
                <th>Patient</th>
                <th>Age</th>
                <th>Phone</th>
                <th>Diagnosis</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {patients.map(p => (
                <tr key={p.id}>
                  <td className="pm-who">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 36, height: 36, borderRadius: '50%', background: 'var(--blue-bg)', color: 'var(--blue)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14, flexShrink: 0 }}>
                        {initials(p.name)}
                      </div>
                      <div>
                        <div style={{ fontWeight: 600, color: 'var(--gray-900)' }}>{p.name}</div>
                        {p.email && <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>{p.email}</div>}
                      </div>
                    </div>
                  </td>
                  <td data-label="Age">{dobToAge(p.dob)}</td>
                  <td data-label="Phone">{p.phone || '—'}</td>
                  <td data-label="Diagnosis" className="pm-diag" style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.diagnosis || '—'}</td>
                  <td data-label="Status">
                    <span className={`status-badge ${p.status === 'active' ? 'status-active' : 'status-inactive'}`}>
                      {p.status === 'active' ? '● Active' : '○ Inactive'}
                    </span>
                    <div style={{ fontSize: 12, marginTop: 4, color: p.pin_reset_requested_at ? 'var(--c-amber)' : 'var(--gray-400)', fontWeight: p.pin_reset_requested_at ? 700 : 400 }}>
                      {p.pin_reset_requested_at ? 'Forgot code' : p.has_pin ? 'Code set' : 'No code yet'}
                    </div>
                  </td>
                  <td className="pm-actions">
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button className="icon-btn" title="Medical calendar (events and treatment cycles)" onClick={() => setCalendarPatient(p)}><Icon name="medical" size={18} /></button>
                      {p.has_pin && (
                        <button className="icon-btn" title="Reset login code" onClick={() => setResettingPin(p)}><Icon name="key" size={18} /></button>
                      )}
                      <button className="icon-btn" onClick={() => setEditing(p)} aria-label="Edit patient" title="Edit patient"><Icon name="edit" size={17} /></button>
                      <button className="icon-btn" onClick={() => setDeleting(p)} aria-label="Delete patient" title="Delete patient"><Icon name="trash" size={17} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showAdd && <PatientModal onSave={addPatient} onClose={() => setShowAdd(false)} />}
      {editing  && <PatientModal initial={editing} onSave={editPatient} onClose={() => setEditing(null)} />}

      {calendarPatient && (
        <MedicalCalendar patient={calendarPatient} onClose={() => setCalendarPatient(null)} />
      )}
      {resettingPin && (
        <ConfirmModal
          message={`Reset the login code of "${resettingPin.name}"? At their next sign-in they will choose a new 4-digit code. Phones already signed in stay signed in.`}
          confirmLabel="Reset code"
          onConfirm={resetPin}
          onClose={() => setResettingPin(null)}
        />
      )}
      {deleting && (
        <ConfirmModal
          message={`Delete patient "${deleting.name}"? All their exercises and reports will be permanently removed.`}
          onConfirm={deletePatient}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
