import { Fragment, useState } from 'react';
import Icon from '../shared/Icon';
// One strength exercise as a card, for phones and tablets.
// Shows the same things as the desktop table row: photo, name, sets / reps / weight
// (editable), work and rest timers, equipment, notes, link, thumbs and the Done button.

export default function StrengthCard({
  ex, meta, done, setOvr, actualSetData,
  workChip, restChip,
  getActual, setActual, setActualSet, addActualSet, removeActualSet,
  rating, onRate, onToggleDone, onOpenImage,
}) {
  const hasImg = ex.img_data || ex.img_url;
  const imgSrc = ex.img_data || ex.img_url;
  const progressive = setOvr.length > 0;
  const [open, setOpen] = useState(false);
  // The plan as big numbers, each with its own small word under it: 4 sets, 4 reps, 5 weight.
  // The patient taps a number to change it to what they really did; a changed number turns amber.
  const plan = (progressive
    ? [['sets', setOvr.length, false]]
    : [['sets', ex.sets, true], ['reps', ex.reps, true], ['weight', ex.weight, true]]
  ).filter(([, v]) => v !== '' && v != null);

  return (
    <div className={`str-card${done ? ' done' : ''}`}>
      <div className="str-card-top">
        <button className="p-ex-icon-btn" onClick={onOpenImage} aria-label={`Show picture of ${ex.name}`}>
          {hasImg ? (
            <img crossOrigin={/\/api\/img\//.test(imgSrc) ? 'anonymous' : undefined} src={imgSrc} alt=""
              className="str-card-img"
              style={ex.img_split ? { objectPosition: '0% 50%' } : undefined} />
          ) : (
            <div className="ex-icon str-card-img" style={{ background: meta.bg, color: meta.color }}>
              {ex.image || <Icon name={meta.iconName} size={22} />}
            </div>
          )}
        </button>

        <div className="str-card-info">
          <button className="str-card-toggle" onClick={() => setOpen(o => !o)} aria-expanded={open}>
            <span className="str-card-name" dir="auto">{ex.name}</span>
          </button>
          {(plan.length > 0 || ex.equipment) && (
            <div className="str-stats">
              {plan.map(([k, planned, editable]) => {
                if (!editable) {
                  return <span key={k} className="str-stat"><b dir="auto">{planned}</b><small>{k}</small></span>;
                }
                const actual = getActual(k);
                const changed = actual !== '' && actual != null && String(actual).trim() !== String(planned).trim();
                const shown = actual !== '' && actual != null ? String(actual) : String(planned);
                return (
                  <label key={k} className={`str-stat str-stat-edit${changed ? ' changed' : ''}`}>
                    <input className="str-stat-in" type="text" inputMode={k === 'weight' ? 'text' : 'numeric'}
                      dir="auto" aria-label={`${k}, planned ${planned}`}
                      value={actual ?? ''} placeholder={String(planned)}
                      style={{ width: `${Math.max(1, shown.length) + 0.4}ch` }}
                      onChange={e => setActual(k, e.target.value)} />
                    <small>{k}</small>
                  </label>
                );
              })}
              {ex.equipment && (
                <span className="str-stat str-stat-eq"><b dir="auto">{ex.equipment}</b><small>equipment</small></span>
              )}
            </div>
          )}
          <button className="str-card-more" onClick={() => setOpen(o => !o)} aria-expanded={open}>
            {open ? 'Less' : 'Details'}<Icon name="chevronDown" size={14} style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
          </button>
        </div>

        <button className={`check-btn${done ? ' done' : ''}`} onClick={onToggleDone}
          aria-pressed={done} aria-label={done ? `${ex.name}: done` : `Mark ${ex.name} as done`}>
          {done ? '✓' : ''}
        </button>
      </div>

      {(workChip || restChip) && (
        <div className="str-card-meta">
          {workChip}
          {restChip}
        </div>
      )}

      {open && (
        <div className="str-card-details">
      {ex.description && (
        <dl className="str-info">
          <dt>How to do it</dt><dd dir="auto">{ex.description}</dd>
        </dl>
      )}

      {progressive ? (
        <div className="str-sets">
          <div className="str-grid str-grid-sets">
            <span className="str-head">Set</span>
            <span className="str-head">Reps</span>
            <span className="str-head">Weight</span>
            {actualSetData.map((s, i) => {
              const planned = setOvr[i]; // undefined for added sets
              return (
                <Fragment key={i}>
                  <span className="str-set-num">{i + 1}</span>
                  <input className="actual-input str-input" type="text" inputMode="numeric"
                    aria-label={`Set ${i + 1} reps`}
                    value={s.reps ?? ''} placeholder={planned?.reps || '—'}
                    onChange={e => setActualSet(i, 'reps', e.target.value)} />
                  <input className="actual-input str-input" type="text"
                    aria-label={`Set ${i + 1} weight`}
                    value={s.weight ?? ''} placeholder={planned?.weight || '—'}
                    onChange={e => setActualSet(i, 'weight', e.target.value)} />
                </Fragment>
              );
            })}
          </div>
          <div className="str-set-actions">
            <button onClick={addActualSet}>+ Add set</button>
            {actualSetData.length > 0 && (
              <button onClick={() => removeActualSet(actualSetData.length - 1)}>− Remove last set</button>
            )}
          </div>
        </div>
      ) : null}

      {ex.notes && <div className="str-card-note">{ex.notes}</div>}

      <div className="str-card-foot">
        {ex.link
          ? <a href={ex.link} target="_blank" rel="noreferrer">🔗 Reference</a>
          : <span />}
        <div className="str-rate">
          {[true, false].map(liked => {
            const active = rating === (liked ? 'liked' : 'disliked');
            return (
              <button key={liked ? 'up' : 'down'} aria-pressed={active}
                className={`str-rate-btn${active ? (liked ? ' liked' : ' disliked') : ''}`}
                onClick={() => onRate(liked)}
                title={liked ? 'Like this exercise' : 'Dislike this exercise'}>
                <Icon name={liked ? 'thumbUp' : 'thumbDown'} size={17} />
              </button>
            );
          })}
        </div>
      </div>
        </div>
      )}
    </div>
  );
}
