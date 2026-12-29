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

  return (
    <div className={`str-card${done ? ' done' : ''}`}>
      <div className="str-card-top">
        <button className="p-ex-icon-btn" onClick={onOpenImage} aria-label={`Show picture of ${ex.name}`}>
          {hasImg ? (
            <img crossOrigin={/\/api\/img\//.test(imgSrc) ? 'anonymous' : undefined} src={imgSrc} alt=""
              className="str-card-img" />
          ) : (
            <div className="ex-icon str-card-img" style={{ background: meta.bg, color: meta.color }}>
              {ex.image || meta.icon}
            </div>
          )}
        </button>

        <div className="str-card-info">
          <div className="str-card-name">{ex.name}</div>
          {ex.description && <div className="str-card-desc">{ex.description}</div>}
        </div>

        <button className={`check-btn${done ? ' done' : ''}`} onClick={onToggleDone}
          aria-pressed={done} aria-label={done ? `${ex.name}: done` : `Mark ${ex.name} as done`}>
          {done ? '✓' : ''}
        </button>
      </div>

      {progressive ? (
        <div className="str-sets">
          {actualSetData.map((s, i) => {
            const planned = setOvr[i]; // undefined for added sets
            return (
              <div key={i} className="str-set-row">
                <span className="str-set-label">Set {i + 1}</span>
                <label className="str-field">
                  <span>Reps</span>
                  <input className="actual-input" type="text" inputMode="numeric"
                    value={s.reps ?? ''} placeholder={planned?.reps || '—'}
                    onChange={e => setActualSet(i, 'reps', e.target.value)} />
                </label>
                <label className="str-field">
                  <span>Weight</span>
                  <input className="actual-input" type="text"
                    value={s.weight ?? ''} placeholder={planned?.weight || '—'}
                    onChange={e => setActualSet(i, 'weight', e.target.value)} />
                </label>
                <button className="str-set-remove" title="Remove set" aria-label={`Remove set ${i + 1}`}
                  onClick={() => removeActualSet(i)}>×</button>
              </div>
            );
          })}
          <button className="str-add-set" onClick={addActualSet}>+ Add set</button>
        </div>
      ) : (
        <div className="str-fields">
          <label className="str-field">
            <span>Sets</span>
            <input className="actual-input" type="text" inputMode="numeric"
              value={getActual('sets')} placeholder={ex.sets || '—'}
              onChange={e => setActual('sets', e.target.value)} />
          </label>
          <label className="str-field">
            <span>Reps</span>
            <input className="actual-input" type="text" inputMode="numeric"
              value={getActual('reps')} placeholder={ex.reps || '—'}
              onChange={e => setActual('reps', e.target.value)} />
          </label>
          <label className="str-field">
            <span>Weight</span>
            <input className="actual-input" type="text"
              value={getActual('weight')} placeholder={ex.weight || '—'}
              onChange={e => setActual('weight', e.target.value)} />
          </label>
        </div>
      )}

      {(workChip || restChip || ex.equipment) && (
        <div className="str-card-meta">
          {workChip}
          {restChip}
          {ex.equipment && <span>🔧 {ex.equipment}</span>}
        </div>
      )}

      {ex.notes && <div className="str-card-note">📝 {ex.notes}</div>}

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
                {liked ? '👍' : '👎'}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
