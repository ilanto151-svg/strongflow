import { useState, useEffect } from 'react';
import api from '../../utils/api';
import { RPE } from '../../constants';
import { targetForType } from '../../utils/rpeTargets';
import { keyToDate, fmtDate } from '../../utils/calendar';
import ReportGraph from './ReportGraph';
import Icon from '../shared/Icon';

export default function Reports({ patient }) {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(false);
  const [view,    setView]    = useState('graph'); // 'graph' | 'list'

  useEffect(() => {
    if (!patient) return;
    setLoading(true);
    api.get(`/reports/${patient.id}`)
      .then(r => setReports(r.data.sort((a, b) => b.day_key - a.day_key)))
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [patient]);

  if (!patient) {
    return (
      <div className="empty">
        <div className="empty-icon"><Icon name="reports" size={36} /></div>
        <div>Select a patient to view their check-in reports.</div>
      </div>
    );
  }

  function rpeColor(v) {
    if (v <= 2) return 'var(--c-lime)';
    if (v <= 5) return 'var(--c-amber)';
    if (v <= 7) return 'var(--c-orange)';
    return 'var(--c-red)';
  }

  // Given planned and actual RPE values, return the styling tokens for the comparison UI.
  function rpeCompare(planned, actual) {
    if (planned == null || actual == null) return null;
    const diff = Number(actual) - Number(planned);
    if (Math.abs(diff) <= 1) {
      return { diff, badge: '✓',          bg: 'var(--c-lime-bg)', border: 'var(--c-lime-line)', color: 'var(--c-lime-text)', label: 'On target' };
    }
    if (diff > 1) {
      return { diff, badge: `▲ +${diff}`, bg: 'var(--c-red-bg)', border: 'var(--c-red-line)', color: 'var(--c-red-text)', label: 'Overload'  };
    }
    return   { diff, badge: `▼ ${diff}`,  bg: 'var(--c-cyan-bg)', border: 'var(--c-cyan-line)', color: 'var(--c-cyan-text)', label: 'Underload' };
  }

  // Chart needs ascending order; list view keeps descending (newest first)
  const sortedAsc = [...reports].sort((a, b) => a.day_key - b.day_key);

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 2 }}>Check-in Reports</h2>
          <p style={{ fontSize: 13, color: 'var(--gray-500)' }}>{patient.name}</p>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className={`btn btn-ghost${view === 'graph' ? ' active-tab' : ''}`} onClick={() => setView('graph')}>Graph</button>
          <button className={`btn btn-ghost${view === 'list'  ? ' active-tab' : ''}`} onClick={() => setView('list')}>List</button>
        </div>
      </div>

      {loading ? (
        <p style={{ color: 'var(--gray-400)' }}>Loading…</p>

      ) : view === 'graph' ? (
        reports.length === 0 ? (
          <div className="empty">
            <div className="empty-icon"><Icon name="insights" size={36} /></div>
            <div>No check-in reports yet. The graph will appear once the patient submits their first check-in.</div>
          </div>
        ) : (
          <ReportGraph patient={patient} reports={sortedAsc} />
        )

      ) : (
        reports.length === 0 ? (
          <div className="empty">
            <div className="empty-icon"><Icon name="note" size={36} /></div>
            <div>No check-in reports submitted yet.</div>
          </div>
        ) : (
          reports.map(r => {
            const date        = keyToDate(r.day_key);
            const sessionRpe  = r.session_rpe  || {};
            const sessionData = r.session_data || {};
            const hasExerciseLog  = Object.keys(sessionData).length > 0;
            const doneCount       = Object.values(sessionData).filter(e => e?.done).length;
            const hasSessionRpe   = Object.keys(sessionRpe).length > 0;
            const typeTargets     = r.planned_rpe_types || {};
            const hasTarget       = r.planned_rpe != null || Object.keys(typeTargets).length > 0;
            const showRpeSection  = hasSessionRpe || hasTarget;

            return (
              <div key={r.id} className="metric-card" style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <span style={{ fontWeight: 700 }}>{fmtDate(date)}</span>
                  <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>
                    {r.submitted_at ? new Date(r.submitted_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}
                  </span>
                </div>

                {/* Fatigue / Pain / Wellbeing */}
                <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                  {[['Fatigue', r.fatigue], ['Pain', r.pain], ['Wellbeing', r.wellbeing]].map(([label, val]) => (
                    <div key={label} style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 11, color: 'var(--gray-400)', marginBottom: 2 }}>{label}</div>
                      <div style={{ fontSize: 26, fontWeight: 800, color: rpeColor(val) }}>{val ?? '—'}</div>
                      <div style={{ fontSize: 10, color: 'var(--gray-400)' }}>{val != null ? RPE[val] : ''}</div>
                    </div>
                  ))}
                </div>

                {/* Session RPE — planned vs actual comparison */}
                {showRpeSection && (
                  <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--gray-100)' }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--gray-400)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 7 }}>
                      Session RPE
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>

                      {/* Planned / target badge */}
                      {(Object.keys(typeTargets).length > 0
                        ? Object.entries(typeTargets)
                        : (r.planned_rpe != null ? [['', r.planned_rpe]] : [])
                      ).map(([tType, tVal]) => (
                        <div key={`t-${tType}`} style={{
                          display: 'flex', alignItems: 'center', gap: 5,
                          background: 'var(--c-lime-bg)', border: '1px solid var(--c-lime-line)',
                          borderRadius: 8, padding: '5px 11px',
                        }}>
                          <span style={{ fontSize: 10, color: 'var(--c-lime-text)', fontWeight: 700 }}>
                            TARGET{tType ? ` · ${tType}` : ''}
                          </span>
                          <span style={{ fontSize: 18, fontWeight: 800, color: 'var(--c-lime-text)', lineHeight: 1 }}>
                            {tVal}
                          </span>
                          <span style={{ fontSize: 10, color: 'var(--c-lime-text)' }}>{RPE[tVal]}</span>
                        </div>
                      ))}

                      {/* Arrow shown only when both target and actual exist */}
                      {hasTarget && hasSessionRpe && (
                        <span style={{ fontSize: 14, color: 'var(--gray-300)', userSelect: 'none' }}>→</span>
                      )}

                      {/* Actual per-type, each with comparison indicator */}
                      {Object.entries(sessionRpe).map(([type, actual]) => {
                        const cleanType = type.includes('_')
                          ? type.split('_').slice(1).join('_')
                          : type;
                        const cmp = rpeCompare(targetForType(r.planned_rpe, typeTargets, cleanType), actual);

                        const bg        = cmp?.bg        ?? 'var(--gray-100)';
                        const border    = cmp?.border    ?? 'var(--gray-200)';
                        const textColor = cmp?.color     ?? 'var(--gray-600)';

                        return (
                          <div key={type} style={{
                            display: 'flex', alignItems: 'center', gap: 5,
                            background: bg, border: `1px solid ${border}`,
                            borderRadius: 8, padding: '5px 11px',
                          }}>
                            <span style={{ fontSize: 10, color: textColor, fontWeight: 700, textTransform: 'capitalize' }}>
                              {cleanType}
                            </span>
                            <span style={{ fontSize: 18, fontWeight: 800, color: textColor, lineHeight: 1 }}>
                              {actual}
                            </span>
                            {cmp && (
                              <span style={{
                                fontSize: 10, fontWeight: 700, color: textColor,
                                background: `color-mix(in srgb, ${textColor} 10%, transparent)`, borderRadius: 5,
                                padding: '1px 5px', marginLeft: 1,
                              }}>
                                {cmp.badge}
                              </span>
                            )}
                          </div>
                        );
                      })}

                      {/* Edge case: planned exists but patient logged nothing */}
                      {hasTarget && !hasSessionRpe && (
                        <span style={{ fontSize: 12, color: 'var(--gray-400)', fontStyle: 'italic' }}>
                          No actual RPE logged
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Exercise log */}
                {hasExerciseLog && (
                  <div style={{ marginTop: 12, borderTop: '2px solid var(--c-cyan-line)', paddingTop: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--c-cyan-text)', marginBottom: 10 }}>
                      Exercise Log — Patient's Actual Performance
                      {doneCount > 0 && (
                        <span style={{ marginLeft: 8, fontWeight: 600, color: 'var(--c-lime-text)' }}>· ✓ {doneCount} marked done</span>
                      )}
                    </div>
                    {Object.values(sessionData).map((ex, i) => (
                      <div key={i} style={{ background: 'var(--c-cyan-bg)', border: '1px solid var(--c-cyan-line)', borderRadius: 10, padding: '10px 14px', marginBottom: 8 }}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--gray-800)', marginBottom: 8 }}>
                          {ex.name}
                          {ex.done && <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--c-lime-text)', background: 'var(--c-lime-bg)', border: '1px solid var(--c-lime-line)', borderRadius: 6, padding: '1px 6px' }}>✓ Done</span>}
                        </div>

                        {ex.set_data ? (
                          /* Progressive sets — one row per set: removed / changed / added */
                          <div>
                            {ex.set_data.map((actual, idx) => {
                              const planned = (ex.p_set_overrides || [])[idx];

                              if (actual.removed) {
                                const plannedStr = planned
                                  ? `${planned.reps || '—'} reps × ${planned.weight || '—'}`
                                  : '';
                                return (
                                  <div key={idx} style={{
                                    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                                    padding: '5px 10px', borderRadius: 7, marginBottom: 5,
                                    background: 'var(--c-red-bg)', border: '1px solid var(--c-red-line)',
                                  }}>
                                    <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--c-red-text)' }}>Set {idx + 1}:</span>
                                    <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--c-red-text)' }}>REMOVED by patient</span>
                                    {plannedStr && <span style={{ fontSize: 12, color: 'var(--c-red-text)' }}>({plannedStr} planned)</span>}
                                  </div>
                                );
                              }

                              if (actual.added) {
                                return (
                                  <div key={idx} style={{
                                    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                                    padding: '5px 10px', borderRadius: 7, marginBottom: 5,
                                    background: 'var(--c-lime-bg)', border: '1px solid var(--c-lime-line)',
                                  }}>
                                    <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--c-lime-text)' }}>Set {idx + 1}:</span>
                                    <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--c-lime-text)' }}>ADDED by patient</span>
                                    <span style={{ fontSize: 13, color: 'var(--c-lime-text)' }}>— {actual.reps || '—'} reps × {actual.weight || '—'}</span>
                                  </div>
                                );
                              }

                              const underReps   = planned?.reps   && actual.reps   && Number(actual.reps)   < Number(planned.reps);
                              const underWeight = planned?.weight && actual.weight && Number(actual.weight) < Number(planned.weight);
                              const under = underReps || underWeight;
                              const plannedStr = planned
                                ? `${planned.reps || '—'} reps × ${planned.weight || '—'}`
                                : '—';
                              const actualStr = `${actual.reps || '—'} reps × ${actual.weight || '—'}`;
                              return (
                                <div key={idx} style={{
                                  display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                                  padding: '5px 10px', borderRadius: 7, marginBottom: 5,
                                  background: under ? 'var(--c-amber-bg)' : 'var(--c-cyan-bg)',
                                  border: `1px solid ${under ? 'var(--c-amber-line)' : 'var(--c-cyan-line)'}`,
                                }}>
                                  <span style={{ fontWeight: 700, fontSize: 13, color: under ? 'var(--c-amber)' : 'var(--gray-700)' }}>
                                    Set {idx + 1}:
                                  </span>
                                  <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>planned {plannedStr}</span>
                                  <span style={{ color: 'var(--gray-300)' }}>→</span>
                                  <span style={{ fontWeight: 700, fontSize: 13, color: under ? 'var(--c-amber)' : 'var(--c-cyan-text)' }}>
                                    actual {actualStr}
                                  </span>
                                  {under && (
                                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-amber-text)', background: 'var(--c-amber-bg)', borderRadius: 5, padding: '1px 6px' }}>
                                      ↓ below target
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (ex.sets || ex.reps || ex.weight || ex.p_sets || ex.p_reps || ex.p_weight) ? (
                          /* Uniform sets — flat stat boxes */
                          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                            {[['Sets', ex.p_sets, ex.sets], ['Reps', ex.p_reps, ex.reps], ['Weight', ex.p_weight, ex.weight]].map(([label, prescribed, actual]) => (
                              <div key={label} style={{ background: 'var(--c-card)', border: '1px solid var(--c-cyan-bg)', borderRadius: 8, padding: '6px 12px', minWidth: 72, textAlign: 'center' }}>
                                <div style={{ fontSize: 10, color: 'var(--gray-400)', fontWeight: 600, textTransform: 'uppercase', marginBottom: 3 }}>{label}</div>
                                {prescribed && <div style={{ fontSize: 11, color: 'var(--gray-400)', marginBottom: 2 }}>Rx: {prescribed}</div>}
                                <div style={{ fontSize: 20, fontWeight: 800, color: !actual ? 'var(--gray-300)' : (prescribed && String(actual).trim() !== String(prescribed).trim()) ? 'var(--c-amber-text)' : 'var(--gray-900)' }}>{actual || '—'}</div>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {/* Per-exercise RPE: planned target vs patient's actual */}
                        {(ex.p_rpe != null || ex.actual_rpe) && (() => {
                          const cmp = rpeCompare(ex.p_rpe, ex.actual_rpe);
                          return (
                            <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--gray-500)', textTransform: 'uppercase', letterSpacing: 0.4 }}>RPE:</span>
                              {ex.p_rpe != null && (
                                <span style={{
                                  fontSize: 12, fontWeight: 700, color: 'var(--c-lime-text)',
                                  background: 'var(--c-lime-bg)', border: '1px solid var(--c-lime-line)',
                                  borderRadius: 7, padding: '2px 9px',
                                }}>
                                  Target {ex.p_rpe} – {RPE[ex.p_rpe]}
                                </span>
                              )}
                              {ex.p_rpe != null && ex.actual_rpe && (
                                <span style={{ color: 'var(--gray-300)' }}>→</span>
                              )}
                              {ex.actual_rpe && (
                                <span style={{
                                  fontSize: 12, fontWeight: 700,
                                  background: cmp ? cmp.bg : 'var(--gray-100)',
                                  color: cmp ? cmp.color : 'var(--gray-600)',
                                  border: `1px solid ${cmp ? cmp.border : 'var(--gray-200)'}`,
                                  borderRadius: 7, padding: '2px 9px',
                                }}>
                                  Actual {ex.actual_rpe} – {RPE[ex.actual_rpe]}
                                  {cmp && (
                                    <span style={{ fontSize: 10, fontWeight: 700, marginLeft: 5, background: `color-mix(in srgb, ${cmp.color} 10%, transparent)`, borderRadius: 4, padding: '0 4px' }}>
                                      {cmp.badge}
                                    </span>
                                  )}
                                </span>
                              )}
                              {ex.p_rpe != null && !ex.actual_rpe && (
                                <span style={{ fontSize: 12, color: 'var(--gray-400)', fontStyle: 'italic' }}>No actual RPE logged</span>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                )}

                {r.notes && <p style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 10, borderTop: '1px solid var(--gray-100)', paddingTop: 10 }}>{r.notes}</p>}
              </div>
            );
          })
        )
      )}
    </div>
  );
}
