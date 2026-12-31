import { useState } from 'react';
import { TYPE_META } from '../../constants';
import { dateToKey, today, isSameDay, sundayOfWeekOffset, currentWeekOffset } from '../../utils/calendar';
import Icon from '../shared/Icon';
import PlanExRow from './PlanExRow';

const fmtShort = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function weekKicker(offset) {
  const cur = currentWeekOffset();
  const sun = sundayOfWeekOffset(offset);
  const sat = new Date(sun); sat.setDate(sat.getDate() + 6);
  const name = offset === cur ? 'This week' : offset === cur + 1 ? 'Next week' : offset === cur - 1 ? 'Last week' : 'Week';
  return `${name} · ${fmtShort(sun)} – ${fmtShort(sat)}`;
}

export default function WeekView({ exercises }) {
  const [weekOffset, setWeekOffset] = useState(() => currentWeekOffset());
  const [expanded, setExpanded]     = useState(() => today().toDateString());

  const weekStart = sundayOfWeekOffset(weekOffset);
  const weekDays  = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart); d.setDate(d.getDate() + i); return d;
  });

  function dayExercises(date) {
    const k = dateToKey(date);
    return exercises.filter(e => e.day_key === k);
  }

  return (
    <div>
      <div className="plan-nav">
        <div className="sf-kicker" style={{ flex: 1 }}>{weekKicker(weekOffset)}</div>
        {weekOffset !== currentWeekOffset() && (
          <button className="plan-today-btn" onClick={() => setWeekOffset(currentWeekOffset())}>Today</button>
        )}
        <button className="icon-btn" aria-label="Previous week" onClick={() => setWeekOffset(o => o - 1)}><Icon name="chevronLeft" size={18} /></button>
        <button className="icon-btn" aria-label="Next week" onClick={() => setWeekOffset(o => o + 1)}><Icon name="chevronRight" size={18} /></button>
      </div>

      {weekDays.map(d => {
        const exs        = dayExercises(d);
        const isToday    = isSameDay(d, today());
        const isExpanded = expanded === d.toDateString();
        const types      = [...new Set(exs.map(e => e.type))];
        const dayName    = d.toLocaleDateString('en-GB', { weekday: 'long' });
        return (
          <div key={d.toDateString()} className={`plan-day${isToday ? ' today' : ''}`}>
            <button className="plan-day-head" disabled={!exs.length}
              aria-expanded={exs.length ? isExpanded : undefined}
              onClick={() => setExpanded(isExpanded ? null : d.toDateString())}>
              <b>{dayName} {d.getDate()}</b>
              {types.map(t => <span key={t} className="plan-dot" style={{ background: TYPE_META[t]?.ring }} />)}
              <span style={{ flex: 1 }} />
              <span className="plan-day-side">
                {isToday ? 'Today' : exs.length ? `${exs.length} exercise${exs.length > 1 ? 's' : ''}` : 'Rest day'}
              </span>
              {exs.length > 0 && <Icon name="chevronDown" size={16} style={{ color: 'var(--gray-400)', transform: isExpanded ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />}
            </button>
            {isExpanded && exs.length > 0 && (
              <div className="plan-day-body">
                {exs.map(ex => <PlanExRow key={ex.instance_id} ex={ex} />)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
