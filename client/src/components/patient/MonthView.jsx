import { useState } from 'react';
import { TYPE_META } from '../../constants';
import { dateToKey, today, isSameDay, fmtDate, localDateStr } from '../../utils/calendar';
import Icon from '../shared/Icon';
import PlanExRow from './PlanExRow';

export default function MonthView({
  exercises,
  treatmentDates = {},
  reminderDates  = {},
  pausedDates    = {},
  onMonthChange,
}) {
  const t = today();
  const [year,     setYear]     = useState(t.getFullYear());
  const [month,    setMonth]    = useState(t.getMonth());
  const [selected, setSelected] = useState(null);

  function prevMonth() {
    let y = year, m = month;
    if (m === 0) { m = 11; y -= 1; } else m -= 1;
    setYear(y); setMonth(m);
    onMonthChange && onMonthChange(y, m);
  }
  function nextMonth() {
    let y = year, m = month;
    if (m === 11) { m = 0; y += 1; } else m += 1;
    setYear(y); setMonth(m);
    onMonthChange && onMonthChange(y, m);
  }

  // Build calendar grid
  const firstDay    = new Date(year, month, 1);
  const startDow    = firstDay.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells       = [];
  for (let i = 0; i < startDow; i++)   cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));

  function dayExs(date) {
    if (!date) return [];
    return exercises.filter(e => e.day_key === dateToKey(date));
  }

  const monthName = new Date(year, month).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const selDateStr = selected ? localDateStr(selected) : null;
  const selExs     = selected ? dayExs(selected) : [];
  const selTxAll   = selDateStr ? (treatmentDates[selDateStr] || []) : [];
  const selTx      = selTxAll.filter(t => (t.display_mode || 'standard') !== 'hidden');
  const selTxHidden = selTxAll.filter(t => t.display_mode === 'hidden');
  const selRm      = selDateStr ? (reminderDates[selDateStr]  || []) : [];
  const selPm      = selDateStr ? (pausedDates[selDateStr]    || []) : [];

  return (
    <div>
      {/* Month navigation */}
      <div className="plan-nav">
        <div className="sf-kicker" style={{ flex: 1, fontSize: 15, color: 'var(--gray-900)' }}>{monthName}</div>
        <button className="icon-btn" aria-label="Previous month" onClick={prevMonth}><Icon name="chevronLeft" size={18} /></button>
        <button className="icon-btn" aria-label="Next month" onClick={nextMonth}><Icon name="chevronRight" size={18} /></button>
      </div>

      {/* Day-of-week headers */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, marginBottom: 4 }}>
        {['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => (
          <div key={d} style={{ textAlign: 'center', fontSize: 12, fontWeight: 700, color: 'var(--gray-500)', padding: '4px 0' }}>{d}</div>
        ))}
      </div>

      {/* Calendar grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4 }}>
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;

          const dateStr = localDateStr(d);
          const exs     = dayExs(d);
          const isToday = isSameDay(d, today());
          const isSel   = selected && isSameDay(d, selected);
          const types   = [...new Set(exs.map(e => e.type))];
          const txList        = treatmentDates[dateStr];
          const visibleTxList = txList ? txList.filter(t => (t.display_mode || 'standard') !== 'hidden') : [];
          const hiddenTxList  = txList ? txList.filter(t => t.display_mode === 'hidden') : [];
          const hasTx         = visibleTxList.length > 0;
          const subtleOnly    = hasTx && visibleTxList.every(t => t.display_mode === 'subtle');
          const isStartDay    = hasTx && visibleTxList.some(t => t.day_of_span === 1);
          const rmList     = reminderDates[dateStr];
          const hasRm      = rmList && rmList.length > 0;
          const pmList     = pausedDates[dateStr];
          const hasPause   = pmList && pmList.length > 0;

          return (
            <button key={i}
              className={`mcell${isToday ? ' today' : ''}${isSel ? ' sel' : ''}${hasTx && !subtleOnly ? ' tx' : ''}`}
              aria-pressed={isSel}
              onClick={() => setSelected(isSel ? null : d)}
            >
              <span className="mcell-num">{d.getDate()}</span>
              <span className="mcell-dots">
                {types.map(tp => <span key={tp} className="plan-dot" style={{ background: TYPE_META[tp]?.ring }} />)}
                {hasTx && !subtleOnly && <span className="plan-dot" title={isStartDay ? 'Treatment starts' : 'Treatment'} style={{ background: 'var(--c-red)' }} />}
                {hasTx && subtleOnly && <span className="plan-dot" style={{ background: 'var(--gray-400)' }} />}
                {hasRm && <span className="plan-dot" title="Reminder" style={{ background: 'var(--c-amber)' }} />}
                {hasPause && !hasTx && <span className="plan-dot" title="On hold" style={{ background: 'var(--gray-400)' }} />}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected day detail panel */}
      {selected && (
        <div style={{ marginTop: 16, padding: 16, background: 'var(--c-card)', borderRadius: 18 }}>

          {/* Date heading */}
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12 }}>{fmtDate(selected)}</div>

          {/* ── Pause section ── */}
          {selPm.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--c-muted)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                <Icon name="pause" size={14} /> On hold
              </div>
              {selPm.map((pm, i) => (
                <div key={i} style={{
                  background: 'var(--c-surface-2)', border: '1px solid var(--c-line-2)',
                  borderRadius: 12, padding: '10px 12px',
                  marginBottom: i < selPm.length - 1 ? 6 : 0,
                }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--c-muted)' }}>
                    {pm.name}
                    {pm.treatment_type && (
                      <span style={{ fontWeight: 400, color: 'var(--c-muted)', marginLeft: 6 }}>{pm.treatment_type}</span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--c-muted)', marginTop: 2 }}>
                    On hold for now
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── Treatment section ── */}
          {selTx.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--c-red-text)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                <Icon name="ribbon" size={14} /> Treatment day
              </div>
              {selTx.map((tx, i) => (
                <div key={i} style={{
                  background: 'var(--c-red-bg)',
                  borderRadius: 12, padding: '10px 12px',
                  marginBottom: i < selTx.length - 1 ? 6 : 0,
                }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--c-red-text)' }}>
                    {tx.name}
                    {tx.treatment_type && (
                      <span style={{ fontWeight: 400, color: 'var(--c-red-text)', marginLeft: 6 }}>{tx.treatment_type}</span>
                    )}
                  </div>
                  {tx.duration_days > 1 && (
                    <div style={{ fontSize: 13, color: 'var(--c-red-text)', marginTop: 2, fontWeight: 600 }}>
                      Day {tx.day_of_span} of {tx.duration_days}
                    </div>
                  )}
                  {tx.notes && (
                    <div style={{ fontSize: 12, color: 'var(--c-red-text)', marginTop: 3 }}>{tx.notes}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* ── Hidden (background) treatments section ── */}
          {selTxHidden.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--gray-500)', marginBottom: 6 }}>
                Background treatments
              </div>
              {selTxHidden.map((tx, i) => (
                <div key={i} style={{
                  background: 'var(--c-surface-2)',
                  borderRadius: 12, padding: '10px 12px',
                  marginBottom: i < selTxHidden.length - 1 ? 6 : 0,
                }}>
                  <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--c-muted)' }}>
                    {tx.name}
                    {tx.treatment_type && (
                      <span style={{ fontWeight: 400, color: 'var(--gray-400)', marginLeft: 6 }}>{tx.treatment_type}</span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--gray-500)', marginTop: 2 }}>Hidden from calendar markers</div>
                </div>
              ))}
            </div>
          )}

          {/* ── Reminder section ── */}
          {selRm.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--c-amber-text)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                <Icon name="bell" size={14} /> Reminders
              </div>
              {selRm.map((rm, i) => (
                <div key={i} style={{
                  background: 'var(--c-amber-bg)',
                  borderRadius: 12, padding: '10px 12px',
                  marginBottom: i < selRm.length - 1 ? 6 : 0,
                }}>
                  {rm.message && (
                    <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--c-amber-text)', marginBottom: 2 }}>
                      {rm.message}
                    </div>
                  )}
                  <div style={{ fontSize: 12, color: 'var(--c-amber-text)' }}>
                    {rm.treatment_name}
                    {rm.timing && (
                      <span style={{ fontWeight: 400, color: 'var(--c-amber-text)', marginLeft: 6 }}>· {rm.timing}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── Exercises section ── */}
          {selExs.length === 0 ? (
            <p style={{ color: 'var(--gray-500)', fontSize: 14, margin: 0 }}>Rest day</p>
          ) : (
            selExs.map(ex => <PlanExRow key={ex.instance_id} ex={ex} />)
          )}
        </div>
      )}
    </div>
  );
}
