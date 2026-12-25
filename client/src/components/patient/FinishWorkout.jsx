import { useState } from 'react';
import Modal from '../shared/Modal';
import { TYPE_META, RPE } from '../../constants';

// One place to finish the day: effort per exercise type, how the patient feels,
// a thumbs up/down on the plan and a note. "Send" sends it all in one report.
// mode 'workout' = a day with exercises; mode 'checkin' = a day without exercises.

function Slider({ id, label, value, onChange, colorClass }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
        <label htmlFor={id} style={{ fontSize: 14, fontWeight: 600, color: 'var(--gray-700)' }}>{label}</label>
        <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--blue)' }}>
          {value}<span style={{ fontSize: 12, fontWeight: 500, color: 'var(--gray-500)', marginLeft: 6 }}>{RPE[value] || ''}</span>
        </span>
      </div>
      <input id={id} type="range" min={0} max={10} step={1} value={value}
        className={colorClass} onChange={e => onChange(+e.target.value)} />
    </div>
  );
}

export default function FinishWorkout({
  mode = 'workout',
  dayLabel,
  types = [],
  doneCount = 0,
  total = 0,
  getTypeRpe,
  setTypeRpe,
  planRating,
  plannedRpe = null,
  onPlanRating,
  initial = {},
  saving = false,
  onSend,
  onClose,
}) {
  const [fatigue,   setFatigue]   = useState(initial.fatigue   ?? 5);
  const [pain,      setPain]      = useState(initial.pain      ?? 3);
  const [wellbeing, setWellbeing] = useState(initial.wellbeing ?? 5);
  const [notes,     setNotes]     = useState(initial.notes     || '');

  const isWorkout = mode === 'workout';

  const footer = (
    <button className="btn btn-primary" style={{ width: '100%', padding: 14, fontSize: 16 }}
      disabled={saving}
      onClick={() => onSend({ fatigue, pain, wellbeing, notes })}>
      {saving ? 'Sending…' : '📤 Send to my therapist'}
    </button>
  );

  return (
    <Modal title={isWorkout ? 'How was your workout?' : 'How do you feel today?'} onClose={onClose} footer={footer}>
      <div style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 16 }}>
        {dayLabel}
        {isWorkout && ` · ${doneCount} of ${total} exercises done · sets you changed are included`}
      </div>

      {isWorkout && types.length > 0 && (
        <div style={{ marginBottom: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>
            Session effort (RPE)
          </div>
          {plannedRpe != null && (
            <div style={{ fontSize: 13, color: '#166534', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '6px 10px', marginBottom: 12 }}>
              🎯 Your therapist's target for this session: {plannedRpe} – {RPE[plannedRpe]}
            </div>
          )}
          {types.map(type => {
            const v = getTypeRpe(type);
            return (
              <Slider key={type} id={`fw-rpe-${type}`}
                label={`${TYPE_META[type]?.icon || ''} ${TYPE_META[type]?.label || type}`}
                value={v === '' || v == null ? 0 : v}
                onChange={val => setTypeRpe(type, val)}
                colorClass={type === 'resistance' ? 'amber' : type === 'aerobic' ? 'blue' : 'green'} />
            );
          })}
        </div>
      )}

      <div style={{ borderTop: isWorkout ? '1px solid var(--gray-100)' : 'none', paddingTop: isWorkout ? 14 : 0 }}>
        {isWorkout && (
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 }}>
            How do you feel?
          </div>
        )}
        <Slider id="fw-pain"      label="🤕 Pain"      value={pain}      onChange={setPain}      colorClass="amber" />
        <Slider id="fw-fatigue"   label="😴 Fatigue"   value={fatigue}   onChange={setFatigue}   colorClass="red" />
        <Slider id="fw-wellbeing" label="😊 Wellbeing" value={wellbeing} onChange={setWellbeing} colorClass="green" />
      </div>

      {isWorkout && onPlanRating && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--gray-700)', marginBottom: 8 }}>Did you like today's plan?</div>
          <div style={{ display: 'flex', gap: 10 }}>
            {[true, false].map(liked => {
              const active = planRating === (liked ? 'liked' : 'disliked');
              return (
                <button key={liked ? 'up' : 'down'} type="button" aria-pressed={active}
                  onClick={() => onPlanRating(liked)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 7, flex: 1, justifyContent: 'center',
                    background: active ? (liked ? '#dcfce7' : '#fee2e2') : 'var(--gray-100)',
                    border: `1px solid ${active ? (liked ? '#86efac' : '#fca5a5') : 'var(--gray-200)'}`,
                    borderRadius: 10, padding: '8px 12px', cursor: 'pointer', fontSize: 18,
                  }}>
                  {liked ? '👍' : '👎'}
                  <span style={{ fontSize: 13, color: active ? (liked ? '#16a34a' : '#dc2626') : 'var(--gray-500)' }}>
                    {liked ? 'Liked it' : 'Not for me'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="form-row" style={{ marginBottom: 0 }}>
        <label className="form-label" htmlFor="fw-notes">Note for your therapist (optional)</label>
        <textarea id="fw-notes" className="form-input" rows={3} value={notes}
          onChange={e => setNotes(e.target.value)}
          placeholder={isWorkout ? 'How did your session go? Any concerns?' : 'Anything you want your therapist to know?'} />
      </div>
    </Modal>
  );
}
