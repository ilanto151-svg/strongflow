import { useState } from 'react';
import Modal from '../shared/Modal';
import { TYPE_META, RPE } from '../../constants';
import Icon from '../shared/Icon';

// One place to finish the day: effort per exercise type, how the patient feels,
// a thumbs up/down on the plan and a note. "Send" sends it all in one report.
// mode 'workout' = a day with exercises; mode 'checkin' = a day without exercises.

// 0-10 answer as one row of number buttons. Nothing is chosen until the patient taps,
// so an answer the patient skipped is sent as empty, not as a made-up number.
function Scale({ id, label, value, onChange, hint, words = false, ends, color }) {
  const chosen = value !== '' && value != null;
  return (
    <div className="fw-scale" role="group" aria-labelledby={`${id}-label`} style={color ? { '--sc': color } : undefined}>
      <div className="fw-scale-head">
        <span id={`${id}-label`} className="fw-scale-label">{label}</span>
        <span className={`fw-scale-value${chosen ? '' : ' is-empty'}`}>
          {chosen ? <>{value}{words && <span className="fw-scale-word">{RPE[value] || ''}</span>}</> : 'Tap a number'}
        </span>
      </div>
      {hint}
      <div className="fw-scale-row">
        {Array.from({ length: 11 }, (_, n) => (
          <button key={n} type="button" aria-pressed={chosen && Number(value) === n}
            aria-label={`${label} ${n}`}
            className={`fw-scale-btn${chosen && Number(value) === n ? ' on' : ''}`}
            onClick={() => onChange(chosen && Number(value) === n ? '' : n)}>{n}</button>
        ))}
      </div>
      {ends && (
        <div className="fw-scale-ends"><span>0 = {ends[0]}</span><span>10 = {ends[1]}</span></div>
      )}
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
  plannedByType = {},
  onPlanRating,
  initial = {},
  saving = false,
  error = '',
  onSend,
  onClose,
}) {
  const [fatigue,   setFatigue]   = useState(initial.fatigue   ?? '');
  const [pain,      setPain]      = useState(initial.pain      ?? '');
  const [wellbeing, setWellbeing] = useState(initial.wellbeing ?? '');
  const orNull = v => (v === '' || v == null ? null : v);
  const missing = [
    ...(mode === 'workout' ? types.filter(t => { const v = getTypeRpe(t); return v === '' || v == null; }).map(t => `${TYPE_META[t]?.label || t} effort`) : []),
    ...[['Pain', pain], ['Fatigue', fatigue], ['Wellbeing', wellbeing]].filter(([, v]) => v === '').map(([l]) => l),
  ];
  const [notes,     setNotes]     = useState(initial.notes     || '');

  const isWorkout = mode === 'workout';

  const footer = (
    <div style={{ width: '100%' }}>
    {missing.length > 0 && (
      <div className="fw-missing">Not answered: {missing.join(', ')}. You can still send.</div>
    )}
    {error && <div className="form-error" role="alert">{error}</div>}
    <button className="btn btn-primary" style={{ width: '100%', padding: 14, fontSize: 16 }}
      disabled={saving}
      onClick={() => onSend({ fatigue: orNull(fatigue), pain: orNull(pain), wellbeing: orNull(wellbeing), notes })}>
      {saving ? 'Sending…' : '📤 Send to my therapist'}
    </button>
    </div>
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
          {types.map(type => {
            const v = getTypeRpe(type);
            const target = plannedByType[type];
            return (
              <div key={type}>
                {target != null && (
                  <div style={{ fontSize: 12, color: 'var(--c-lime-text)', marginBottom: 2 }}>
                    Target: {target} – {RPE[target]}
                  </div>
                )}
                <Scale id={`fw-rpe-${type}`}
                  label={`${TYPE_META[type]?.icon || ''} ${TYPE_META[type]?.label || type} effort`}
                  value={v} words color={TYPE_META[type]?.ring || TYPE_META[type]?.color}
                  onChange={val => setTypeRpe(type, val)} />
              </div>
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
        <Scale id="fw-pain"      label="🤕 Pain"      color="var(--c-red)"    value={pain}      onChange={setPain}      ends={['no pain', 'worst pain']} />
        <Scale id="fw-fatigue"   label="😴 Fatigue"   color="var(--c-amber)"  value={fatigue}   onChange={setFatigue}   ends={['no fatigue', 'exhausted']} />
        <Scale id="fw-wellbeing" label="😊 Wellbeing" color="var(--c-violet)" value={wellbeing} onChange={setWellbeing} ends={['very bad', 'very good']} />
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
                    background: active ? (liked ? 'var(--c-lime-bg)' : 'var(--c-red-bg)') : 'var(--gray-100)',
                    border: `1px solid ${active ? (liked ? 'var(--c-lime-line)' : 'var(--c-red-line)') : 'var(--gray-200)'}`,
                    borderRadius: 10, padding: '8px 12px', cursor: 'pointer', fontSize: 18,
                  }}>
                  <Icon name={liked ? 'thumbUp' : 'thumbDown'} size={17} />
                  <span style={{ fontSize: 13, color: active ? (liked ? 'var(--c-lime)' : 'var(--c-red)') : 'var(--gray-500)' }}>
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
