import { useState } from 'react';
import ClinicalEvents from './ClinicalEvents';
import TreatmentSchedule from './TreatmentSchedule';

// One place for a patient's medical dates: one-off or repeating events (scans, visits,
// tests) and treatment cycles (chemo, radiation...). Both send reminders to your phone.
export default function MedicalCalendar({ patient, onClose, initialTab = 'events' }) {
  const [tab, setTab] = useState(initialTab);
  const tabBtn = (id, label) => (
    <button
      className={`btn ${tab === id ? 'btn-primary' : 'btn-ghost'}`}
      style={{ fontSize: 13 }}
      onClick={() => setTab(id)}
      aria-pressed={tab === id}
    >
      {label}
    </button>
  );
  return (
    <div className="overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 720, width: '100%' }} onClick={e => e.stopPropagation()}>
        <div className="modal-hd">
          <span className="modal-title">🗓️ Medical calendar · {patient.name}</span>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            {tabBtn('events', '📅 Events')}
            {tabBtn('treatments', '💊 Treatment cycles')}
          </div>
          {tab === 'events' ? <ClinicalEvents patient={patient} /> : <TreatmentSchedule patient={patient} />}
        </div>
      </div>
    </div>
  );
}
