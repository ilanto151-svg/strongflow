import { useState, useEffect } from 'react';
import { distanceLine } from '../../utils/distance';
import api from '../../utils/api';
import { RPE } from '../../constants';
import { targetForType } from '../../utils/rpeTargets';
import { keyToDate, fmtDate } from '../../utils/calendar';
import ReportGraph from './ReportGraph';
import Icon from '../shared/Icon';
import Loading from '../shared/Loading';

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
        <Loading variant="report" rows={2} label="Loading reports" />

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

                {r.unwell && (
                  <div style={{ background: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)', borderRadius: 10, padding: '8px 12px', fontWeight: 700, fontSize: 14, marginBottom: 12 }}>
                    Not feeling well today
                  </div>
                )}

                {/* Fatigue / Pain / Wellbeing */}
                <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                  {[['Fatigue', r.fatigue, false], ['Pain', r.pain, false], ['Wellbeing', r.wellbeing, true]].map(([label, val, higherIsBetter]) => (
                    <div key={label} style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 12, color: 'var(--gray-400)', marginBottom: 2 }}>{label}</div>
                      {/* Wellbeing: the patient answers 0 = very bad, 10 = very good, so high is green */}
                      <div style={{ fontSize: 26, fontWeight: 800, color: val == null ? 'var(--gray-300)' : rpeColor(higherIsBetter ? 10 - val : val) }}>{val ?? '—'}</div>
                      <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>{val != null ? (higherIsBetter ? wellbeingWord(val) : RPE[val]) : ''}</div>
                    </div>
                  ))}
                </div>

                {/* Session effort: one line per type, planned → reported */}
                {showRpeSection && (() => {
                  const types = [...new Set([
                    ...Object.keys(sessionRpe).map(cleanType),
                    ...Object.keys(typeTargets),
                  ])];
                  if (types.length === 0 && r.planned_rpe != null) types.push('');
                  const reported = type => {
                    const k = Object.keys(sessionRpe).find(x => cleanType(x) === type);
                    return k != null ? sessionRpe[k] : null;
                  };
                  return (
                    <div className="rp-sec">
                      {types.map(type => {
                        const planned = targetForType(r.planned_rpe, typeTargets, type);
                        const actual  = reported(type);
                        const diff    = planned != null && actual != null ? Number(actual) - Number(planned) : null;
                        const tone    = diff == null ? '' : diff > 1 ? ' up' : diff < -1 ? ' down' : ' ok';
                        return (
                          <div key={type || 'all'} className={`rp-effort${tone}`}>
                            <span className="rp-effort-k">RPE{type ? ` · ${type[0].toUpperCase()}${type.slice(1)}` : ''}:</span>
                            {planned != null && <span>planned <b>{planned}</b></span>}
                            {planned != null && actual != null && <span className="rp-arrow">→</span>}
                            {actual != null
                              ? <span>reported <b className="rp-effort-v">{actual}</b></span>
                              : <span className="rp-muted">not reported</span>}
                            {diff != null && diff !== 0 && <span className="rp-effort-d">({diff > 0 ? '+' : ''}{diff})</span>}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* Exercises: one table, a row per exercise; what was done, plan small next to it when different */}
                {hasExerciseLog && (
                  <div className="rp-sec">
                    <div className="rp-head">Exercises · {doneCount}/{Object.keys(sessionData).length} done</div>
                    <table className="rp-table">
                      <thead>
                        <tr><th /><th>Sets</th><th>Reps</th><th>Weight</th></tr>
                      </thead>
                      <tbody>
                        {Object.values(sessionData).map((ex, i) => (
                          <ExerciseRows key={i} ex={ex} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {r.notes && <p className="rp-note"><b>Note:</b> <span dir="auto">{r.notes}</span></p>}
              </div>
            );
          })
        )
      )}
    </div>
  );
}

// Session RPE keys can carry a prefix ("day_resistance"); the type is the part after it.
function cleanType(key) {
  return key.includes('_') ? key.split('_').slice(1).join('_') : key;
}

// Words for the wellbeing answer, on the patient's own scale (0 very bad, 10 very good)
function wellbeingWord(v) {
  const n = Number(v);
  if (n <= 2) return 'Very bad';
  if (n <= 4) return 'Bad';
  if (n <= 6) return 'OK';
  if (n <= 8) return 'Good';
  return 'Very good';
}

const blank = v => v == null || String(v).trim() === '';

// One value cell: what the patient did; when it differs from the plan, amber with the plan small next to it.
function Cell({ did, plan }) {
  if (blank(did) && blank(plan)) return <td className="rp-v rp-muted">—</td>;
  if (blank(did)) return <td className="rp-v">{plan}</td>;           // nothing written = as planned
  const changed = !blank(plan) && String(did).trim() !== String(plan).trim();
  return (
    <td className={`rp-v${changed ? ' chg' : ''}`}>
      {did}{changed && <small> /{plan}</small>}
    </td>
  );
}

function ExerciseRows({ ex }) {
  const name = (
    <td>
      <div className="rp-name">
        <span className={`rp-tick${ex.done ? ' on' : ''}`} aria-label={ex.done ? 'Done' : 'Not done'}>{ex.done ? '✓' : ''}</span>
        <span dir="auto">{ex.name}</span>
      </div>
    </td>
  );
  const effort = (ex.p_rpe != null || ex.actual_rpe) && (
    <tr className="rp-sub">
      <td colSpan={4}>
        RPE: {ex.p_rpe != null && <>planned <b>{ex.p_rpe}</b></>}
        {ex.p_rpe != null && ex.actual_rpe && ' → '}
        {ex.actual_rpe ? <>reported <b>{ex.actual_rpe}</b></> : <span className="rp-muted"> not reported</span>}
      </td>
    </tr>
  );

  const dist = distanceLine(ex.distance) && (
    <tr className="rp-sub">
      <td colSpan={4}>Distance: <b>{distanceLine(ex.distance)}</b></td>
    </tr>
  );

  if (ex.set_data) {
    // Sets that change from set to set: a row per set under the name
    return (
      <>
        <tr>{name}<td className="rp-v">{ex.set_data.filter(s => !s.removed).length}{ex.set_data.length !== (ex.p_set_overrides || []).length && <small> /{(ex.p_set_overrides || []).length}</small>}</td><td /><td /></tr>
        {ex.set_data.map((s, idx) => {
          const planned = (ex.p_set_overrides || [])[idx] || {};
          if (s.removed) {
            return <tr key={idx} className="rp-sub"><td>Set {idx + 1}</td><td colSpan={3} className="rp-removed">Removed</td></tr>;
          }
          return (
            <tr key={idx} className="rp-sub">
              <td>Set {idx + 1}{s.added && <span className="rp-added"> added</span>}</td>
              <td />
              <Cell did={s.reps} plan={s.added ? '' : planned.reps} />
              <Cell did={s.weight} plan={s.added ? '' : planned.weight} />
            </tr>
          );
        })}
        {effort}
      </>
    );
  }

  return (
    <>
      <tr>
        {name}
        <Cell did={ex.sets} plan={ex.p_sets} />
        <Cell did={ex.reps} plan={ex.p_reps} />
        <Cell did={ex.weight} plan={ex.p_weight} />
      </tr>
      {effort}
      {dist}
    </>
  );
}
