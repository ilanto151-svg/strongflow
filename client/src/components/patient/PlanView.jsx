import { useState } from 'react';
import WeekView from './WeekView';
import MonthView from './MonthView';
import { track } from '../../utils/usage';

// One "Plan" tab for the patient: the week or the whole month.
export default function PlanView({ exercises }) {
  const [mode, setMode] = useState('week');
  const btn = (id, label) => (
    <button
      className={`view-toggle-btn${mode === id ? ' active' : ''}`}
      onClick={() => { if (id !== mode) track('plan_mode', id); setMode(id); }}
      aria-pressed={mode === id}
    >
      {label}
    </button>
  );
  return (
    <div>
      <div className="today-head">
        <div className="sf-title">Plan</div>
        <div className="view-toggle" role="group" aria-label="Plan view">
          {btn('week', 'Week')}
          {btn('month', 'Month')}
        </div>
      </div>
      {mode === 'week' ? <WeekView exercises={exercises} /> : <MonthView exercises={exercises} />}
    </div>
  );
}
