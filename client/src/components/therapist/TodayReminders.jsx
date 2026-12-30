// "Today" box at the top of the therapist's plan screen: today's treatment days,
// treatment reminders and clinical events for all active patients, each with the
// patient's name. Tapping a row opens that patient.
import { useEffect, useState } from 'react';
import api from '../../utils/api';

const KIND_LABEL = { event: 'Event', treatment: 'Treatment', reminder: 'Reminder' };

export default function TodayReminders({ patients, activePatientId, onOpen, refreshKey }) {
  const [items, setItems] = useState(null);
  const [open, setOpen] = useState(() => localStorage.getItem('sf_today_box') !== 'closed');

  useEffect(() => {
    let alive = true;
    api.get('/reminders/today')
      .then(r => { if (alive) setItems(r.data.items || []); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [refreshKey]);

  if (!items || items.length === 0) return null;

  function toggle() {
    const next = !open;
    setOpen(next);
    localStorage.setItem('sf_today_box', next ? 'open' : 'closed');
  }

  return (
    <section className="today-rem" aria-label="Today's reminders for all patients">
      <button className="today-rem-hd" onClick={toggle} aria-expanded={open}>
        <span>Today · {items.length} {items.length === 1 ? 'reminder' : 'reminders'}</span>
        <span className="today-rem-chev" aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <ul className="today-rem-list">
          {items.map((it, i) => {
            const p = patients.find(x => x.id === it.patient_id);
            return (
              <li key={i}>
                <button className={`today-rem-row${it.patient_id === activePatientId ? ' active' : ''}`}
                  onClick={() => p && onOpen(p)} disabled={!p}>
                  <span className="today-rem-name" dir="auto">{it.patient_name}</span>
                  <span className={`today-rem-kind k-${it.kind}${it.priority === 'important' ? ' important' : ''}`}>{KIND_LABEL[it.kind] || ''}</span>
                  <span className="today-rem-text" dir="auto">{it.text}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
