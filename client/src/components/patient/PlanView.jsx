import { useState } from 'react';
import WeekView from './WeekView';
import MonthView from './MonthView';

// One "Plan" tab for the patient: the week or the whole month.
export default function PlanView({ exercises }) {
  const [mode, setMode] = useState('week');
  const btn = (id, label) => (
    <button
      className={`btn ${mode === id ? 'btn-primary' : 'btn-ghost'}`}
      style={{ flex: 1, fontSize: 14 }}
      onClick={() => setMode(id)}
      aria-pressed={mode === id}
    >
      {label}
    </button>
  );
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {btn('week', 'Week')}
        {btn('month', 'Month')}
      </div>
      {mode === 'week' ? <WeekView exercises={exercises} /> : <MonthView exercises={exercises} />}
    </div>
  );
}
