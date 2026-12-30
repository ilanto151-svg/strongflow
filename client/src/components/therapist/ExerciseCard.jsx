import { useState } from 'react';
import { TYPE_META, RPE } from '../../constants';
import Modal from '../shared/Modal';
import ExerciseForm from './ExerciseForm';
import Icon from '../shared/Icon';
import { ConfirmModal } from '../shared/Modal';

// noProgression — load/intensity fields unchanged for ≥14 days (amber)
// noVariation   — same exercise name in plan for ≥14 days (purple)
// Both default to false so any caller that doesn't pass them is unaffected.
export default function ExerciseCard({
  ex,
  onEdit,
  onDelete,
  onCopy,
  onCrossPatientCopy,
  noProgression   = false,
  noVariation     = false,
  patientModified = false,
  patientDone     = false,
  autoFilled      = false,
  overridden      = false,
  selectMode      = false,
  selected        = false,
  onToggleSelect,
  rating          = null,  // 'liked' | 'disliked' | null
  diffs           = [],    // change diff objects from computeDiffs
  diffsAcked      = false, // whether therapist has acknowledged these changes
}) {
  const [open,       setOpen]       = useState(false);
  const [editing,    setEditing]    = useState(false);
  const [confirming, setConfirming] = useState(false);

  const meta         = TYPE_META[ex.type] || TYPE_META.other;
  const intervals    = ex.intervals
    ? (() => { try { return JSON.parse(ex.intervals); } catch { return []; } })()
    : [];
  const setOverrides = ex.set_overrides
    ? (() => { try { return JSON.parse(ex.set_overrides); } catch { return []; } })()
    : [];
  const aerEquip = ex.aerobic_equipment
    ? (() => { try { return JSON.parse(ex.aerobic_equipment); } catch { return null; } })()
    : null;
  const equipLabels = aerEquip ? [
    ...aerEquip.selected,
    ...(aerEquip.other ? [`Other: ${aerEquip.other}`] : []),
  ] : [];

  return (
    <>
      <div
        className="ex-card"
        style={selected ? { outline: '2px solid var(--c-cyan)', outlineOffset: 1, background: 'var(--c-cyan-bg)' } : undefined}
      >
        <div
          className="ex-head"
          onClick={() => selectMode ? onToggleSelect?.() : setOpen(o => !o)}
          style={selectMode ? { cursor: 'pointer' } : undefined}
        >

          {selectMode && (
            <input
              type="checkbox"
              checked={selected}
              onChange={e => { e.stopPropagation(); onToggleSelect?.(); }}
              onClick={e => e.stopPropagation()}
              style={{ width: 15, height: 15, flexShrink: 0, cursor: 'pointer', accentColor: 'var(--c-cyan)' }}
            />
          )}

          <div className="ex-icon" style={{ background: meta.bg, color: meta.color }}>
            {ex.image || meta.icon}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--gray-900)', display: 'flex', alignItems: 'center', gap: 6 }}>
              {ex.name}
              {rating && (
                <span
                  title={rating === 'liked' ? 'Patient liked this exercise' : 'Patient disliked this exercise'}
                  style={{ fontSize: 14, cursor: 'default', lineHeight: 1 }}
                >
                  <Icon name={rating === 'liked' ? 'thumbUp' : 'thumbDown'} size={15} style={{ color: rating === 'liked' ? 'var(--c-lime)' : 'var(--c-red)' }} />
                </span>
              )}
            </div>

            {/* Subtitle row: type pill · equipment · alert badges */}
            <div style={{
              fontSize: 12,
              color: 'var(--gray-500)',
              marginTop: 1,
              display: 'flex',
              gap: 6,
              flexWrap: 'wrap',
              alignItems: 'center',
            }}>
              <span style={{
                background: meta.bg,
                color: meta.color,
                borderRadius: 8,
                padding: '1px 7px',
                fontWeight: 600,
              }}>
                {meta.label}
              </span>

              {ex.equipment && <span style={{ marginLeft: 2 }}>{ex.equipment}</span>}

              {/* Aerobic equipment badges */}
              {equipLabels.map(label => (
                <span key={label} style={{
                  background: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)',
                  border: '1px solid var(--c-cyan-line)', borderRadius: 8,
                  padding: '1px 7px', fontWeight: 500, fontSize: 11,
                  whiteSpace: 'nowrap',
                }}>{label}</span>
              ))}
              {aerEquip?.incline && (
                <span style={{
                  background: 'var(--c-amber-bg)', color: 'var(--c-amber-text)',
                  border: '1px solid var(--c-amber-line)', borderRadius: 8,
                  padding: '1px 7px', fontWeight: 600, fontSize: 11,
                  whiteSpace: 'nowrap',
                }}>Incline {aerEquip.incline}</span>
              )}

              {/* Progression alert — amber */}
              {noProgression && (
                <span
                  title="Sets / reps / weight / duration / RPE have not changed in 2+ weeks"
                  style={{
                    background: 'var(--c-amber-bg)',
                    color: 'var(--c-amber-text)',
                    border: '1px solid var(--c-amber-line)',
                    borderRadius: 8,
                    padding: '1px 7px',
                    fontWeight: 600,
                    fontSize: 11,
                    cursor: 'default',
                    whiteSpace: 'nowrap',
                  }}
                >
                  No progression
                </span>
              )}

              {/* Variation alert — purple */}
              {noVariation && (
                <span
                  title="Same exercise has been in the plan for 2+ weeks — consider introducing a variation"
                  style={{
                    background: 'var(--c-violet-bg)',
                    color: 'var(--c-violet-text)',
                    border: '1px solid var(--c-violet-line)',
                    borderRadius: 8,
                    padding: '1px 7px',
                    fontWeight: 600,
                    fontSize: 11,
                    cursor: 'default',
                    whiteSpace: 'nowrap',
                  }}
                >
                  No variation
                </span>
              )}

              {/* Auto-filled badge — teal (hidden once manually overridden) */}
              {autoFilled && !overridden && (
                <span
                  title="One or more fields were auto-filled by Global Rules"
                  style={{
                    background: 'var(--c-lime-bg)',
                    color: 'var(--c-lime-text)',
                    border: '1px solid var(--c-lime-line)',
                    borderRadius: 8,
                    padding: '1px 7px',
                    fontWeight: 600,
                    fontSize: 11,
                    cursor: 'default',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Auto-filled
                </span>
              )}

              {/* Overridden badge — shown when therapist manually edited an auto-filled exercise */}
              {overridden && (
                <span
                  title="Started from Global Rules then manually customised"
                  style={{
                    background: 'var(--c-violet-bg)',
                    color: 'var(--c-violet-text)',
                    border: '1px solid var(--c-violet-line)',
                    borderRadius: 8,
                    padding: '1px 7px',
                    fontWeight: 600,
                    fontSize: 11,
                    cursor: 'default',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Custom
                </span>
              )}

              {/* Patient checked this exercise as done */}
              {patientDone && (
                <span
                  title="The patient marked this exercise as done"
                  style={{
                    background: 'var(--c-lime-bg)',
                    color: 'var(--c-lime-text)',
                    border: '1px solid var(--c-lime-line)',
                    borderRadius: 8,
                    padding: '1px 7px',
                    fontWeight: 600,
                    fontSize: 11,
                    cursor: 'default',
                    whiteSpace: 'nowrap',
                  }}
                >
                  ✓ Done
                </span>
              )}

              {/* Patient modified badge — only when no diffs computed (fallback) */}
              {patientModified && diffs.length === 0 && (
                <span
                  title="Patient submitted actual sets / reps / weight for this exercise"
                  style={{
                    background: 'var(--c-amber-bg)',
                    color: 'var(--c-amber-text)',
                    border: '1px solid var(--c-amber-line)',
                    borderRadius: 8,
                    padding: '1px 7px',
                    fontWeight: 600,
                    fontSize: 11,
                    cursor: 'default',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Patient modified
                </span>
              )}
            </div>

            {/* Patient change pills */}
            {diffs.length > 0 && (
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 5 }}>
                {diffs.map(d => (
                  <span key={d.id} title={d.label} style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    background: diffsAcked ? 'var(--c-surface-2)' : (d.type === 'removed' ? 'var(--c-red-bg)' : d.type === 'added' ? 'var(--c-lime-bg)' : 'var(--c-amber-bg)'),
                    color:      diffsAcked ? 'var(--c-muted)' : (d.type === 'removed' ? 'var(--c-red)'  : d.type === 'added' ? 'var(--c-lime)'  : 'var(--c-amber)'),
                    border: `1px solid ${diffsAcked ? 'var(--c-line)' : (d.type === 'removed' ? 'var(--c-red-line)' : d.type === 'added' ? 'var(--c-lime-line)' : 'var(--c-amber-line)')}`,
                    borderRadius: 8, padding: '2px 8px',
                    fontSize: 11, fontWeight: diffsAcked ? 400 : 600,
                    whiteSpace: 'nowrap', cursor: 'default',
                  }}>
                    <span style={{ fontSize: 11 }}>{d.icon}</span>
                    {d.label}
                  </span>
                ))}
                {diffsAcked && (
                  <span style={{ fontSize: 10, color: 'var(--c-muted)', alignSelf: 'center' }}>✓ seen</span>
                )}
              </div>
            )}
          </div>

          <div className="ex-actions">
            <button
              className="icon-btn"
              title="Copy exercise (same patient)"
              onClick={e => { e.stopPropagation(); onCopy(ex); }}
            ><Icon name="copy" size={17} /></button>
            {onCrossPatientCopy && (
              <button
                className="icon-btn"
                title="Copy exercise to another patient"
                onClick={e => { e.stopPropagation(); onCrossPatientCopy(ex); }}
              ><Icon name="send" size={17} /></button>
            )}
            <button className="icon-btn" title="Edit exercise" aria-label="Edit exercise" onClick={e => { e.stopPropagation(); setEditing(true); }}><Icon name="edit" size={17} /></button>
            <button className="icon-btn" title="Delete exercise" aria-label="Delete exercise" onClick={e => { e.stopPropagation(); setConfirming(true); }}><Icon name="trash" size={17} /></button>
          </div>

          {!selectMode && <span className={`chevron${open ? ' open' : ''}`}>▼</span>}
        </div>

        {open && (
          <div className="ex-body">
            {ex.description && (
              <p style={{ fontSize: 13, color: 'var(--gray-600)', marginBottom: 12 }}>
                {ex.description}
              </p>
            )}
            <div className="ex-grid">
              {ex.type === 'resistance' && <>
                {ex.sets   && <div className="stat-box"><span className="stat-label">Sets</span><span className="stat-val">{ex.sets}</span></div>}
                {!setOverrides.length && ex.reps   && <div className="stat-box"><span className="stat-label">Reps</span><span className="stat-val">{ex.reps}</span></div>}
                {!setOverrides.length && ex.weight && <div className="stat-box"><span className="stat-label">Weight</span><span className="stat-val">{ex.weight}</span></div>}
                {ex.rest   && <div className="stat-box"><span className="stat-label">Rest</span><span className="stat-val">{ex.rest}</span></div>}
                {ex.duration && <div className="stat-box"><span className="stat-label">Work time</span><span className="stat-val">{ex.duration}</span></div>}
              </>}
              {(ex.type === 'aerobic' || ex.type === 'other') && ex.duration && (
                <div className="stat-box"><span className="stat-label">Duration</span><span className="stat-val">{ex.duration}</span></div>
              )}
              {(ex.type === 'aerobic' || ex.type === 'other') && ex.distance && (
                <div className="stat-box"><span className="stat-label">Distance</span><span className="stat-val">{ex.distance}</span></div>
              )}
              {(ex.type === 'aerobic' || ex.type === 'other') && ex.speed && (
                <div className="stat-box"><span className="stat-label">Speed</span><span className="stat-val">{ex.speed}</span></div>
              )}
            </div>

            {ex.type === 'resistance' && setOverrides.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <table className="interval-table">
                  <thead>
                    <tr><th>Set</th><th>Reps</th><th>Weight</th></tr>
                  </thead>
                  <tbody>
                    {setOverrides.map((s, i) => (
                      <tr key={i}>
                        <td style={{ fontWeight: 700 }}>{i + 1}</td>
                        <td>{s.reps || '—'}</td>
                        <td>{s.weight || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {ex.type === 'aerobic' && intervals.length > 0 && (() => {
              const hasSpeed   = intervals.some(r => r.speed);
              const hasHR      = intervals.some(r => r.target_hr);
              const hasRpe     = intervals.some(r => r.rpe != null && r.rpe !== '');
              const hasIntens  = intervals.some(r => r.intensity);
              const hasIncline = intervals.some(r => r.incline);
              const hasEquip   = intervals.some(r => r.equipment);
              const hasDesc    = intervals.some(r => r.description);
              return (
                <div style={{ marginTop: 12, overflowX: 'auto' }}>
                  <table className="interval-table">
                    <thead>
                      <tr>
                        <th style={{ width: 24 }}>#</th>
                        {hasIntens  && <th>Intensity</th>}
                        <th>Duration</th>
                        {hasRpe     && <th>RPE</th>}
                        {hasHR      && <th>Heart Rate</th>}
                        {hasEquip   && <th>Equipment</th>}
                        {hasIncline && <th>Incline/Res.</th>}
                        {hasSpeed   && <th>Speed</th>}
                        {hasDesc    && <th>Note</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {intervals.map((row, i) => (
                        <tr key={row.id || i}>
                          <td style={{ fontWeight: 700, color: 'var(--gray-400)', textAlign: 'center' }}>{i + 1}</td>
                          {hasIntens  && <td>{row.intensity || '—'}</td>}
                          <td>{row.duration || '—'}</td>
                          {hasRpe     && <td>{row.rpe != null && row.rpe !== '' ? `${row.rpe} – ${RPE[row.rpe] || ''}` : '—'}</td>}
                          {hasHR      && <td>{row.target_hr || '—'}</td>}
                          {hasEquip   && <td>{row.equipment || '—'}</td>}
                          {hasIncline && <td>{row.incline || '—'}</td>}
                          {hasSpeed   && <td>{row.speed || '—'}</td>}
                          {hasDesc    && <td style={{ fontStyle: 'italic', color: 'var(--gray-500)' }}>{row.description || ''}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}

            {ex.notes && (
              <p style={{ fontSize: 13, color: 'var(--gray-500)', marginTop: 10 }}>{ex.notes}</p>
            )}
            {ex.link && (
              <a href={ex.link} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: 'var(--blue)' }}>
                Reference link
              </a>
            )}
            {ex.img_data && (
              <div style={{ marginTop: 10 }}>
                <img crossOrigin={/\/api\/img\//.test(ex.img_data || '') ? 'anonymous' : undefined} src={ex.img_data} alt={ex.name} style={{ maxHeight: 160, borderRadius: 8 }} />
              </div>
            )}
          </div>
        )}
      </div>

      {editing && (
        <div className="overlay">
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-hd">
              <span className="modal-title">Edit Exercise</span>
              <button className="icon-btn" onClick={() => setEditing(false)}>✕</button>
            </div>
            <div className="modal-body">
              <ExerciseForm
                initial={ex}
                onSave={async updated => { if ((await onEdit(updated)) !== false) setEditing(false); return true; }}
                onClose={() => setEditing(false)}
              />
            </div>
          </div>
        </div>
      )}

      {confirming && (
        <ConfirmModal
          message={`Delete "${ex.name}"? This cannot be undone.`}
          onConfirm={() => { onDelete(); setConfirming(false); }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}
