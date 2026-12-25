import { useState, useEffect, Fragment } from 'react';
import api from '../../utils/api';
import { DAYS, TYPE_META, RPE } from '../../constants';
import { dateToKey, keyToDate, sundayOfWeekOffset, weekSunday, today, isSameDay, fmtDate, currentWeekOffset } from '../../utils/calendar';
import Lightbox from '../shared/Lightbox';
import { parseDuration, formatSeconds } from '../../utils/duration';
import { unlockAudio, speak } from '../../utils/timerAlerts';

const DONE_KEY   = 'om_done_ex';
const SRPE_KEY   = 'om_session_rpe';
const ACTUAL_KEY = 'om_actual_data';

function loadDone()   { try { return JSON.parse(localStorage.getItem(DONE_KEY)   || '{}'); } catch { return {}; } }
function saveDone(d)  { localStorage.setItem(DONE_KEY,   JSON.stringify(d)); }
function loadSRpe()   { try { return JSON.parse(localStorage.getItem(SRPE_KEY)   || '{}'); } catch { return {}; } }
function saveSRpe(d)  { localStorage.setItem(SRPE_KEY,   JSON.stringify(d)); }
function loadActual() { try { return JSON.parse(localStorage.getItem(ACTUAL_KEY) || '{}'); } catch { return {}; } }
function saveActual(d){ localStorage.setItem(ACTUAL_KEY, JSON.stringify(d)); }

// Build a name→{sets,reps,weight,date} map from submitted reports (most recent first)
function buildPrevByName(reports) {
  const byName = {};
  [...reports]
    .filter(r => r.session_data && r.submitted_at)
    .sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at))
    .forEach(r => {
      const date = r.submitted_at.split('T')[0];
      Object.values(r.session_data).forEach(ex => {
        if (!byName[ex.name] && (ex.sets || ex.reps || ex.weight)) {
          byName[ex.name] = { sets: ex.sets || '', reps: ex.reps || '', weight: ex.weight || '', date };
        }
      });
    });
  return byName;
}

// Rows of an interval workout that have a readable time, as timer steps
function intervalSteps(intervals) {
  return intervals
    .map((row, i) => {
      const seconds = parseDuration(row.duration, 'min');
      if (!seconds) return null;
      const extra = row.intensity || row.description || '';
      return { row: i, label: `Interval ${i + 1}${extra ? ` · ${extra}` : ''}`, seconds, say: row.intensity || `Interval ${i + 1}` };
    })
    .filter(Boolean);
}

export default function TodayView({ patient, exercises, reports = [], reload, onStartTimer }) {
  const [selectedDate, setSelectedDate] = useState(today());
  const [weekOffset, setWeekOffset]     = useState(() => currentWeekOffset());
  const [done, setDone]                 = useState(loadDone);
  const [sessionRpe, setSessionRpe]     = useState(loadSRpe);
  const [actualData, setActualData]     = useState(loadActual);
  const [lightbox, setLightbox]         = useState(null);
  const [savingReport, setSavingReport] = useState(false);
  const [workoutSaved, setWorkoutSaved] = useState(false);
  const [actualDirty, setActualDirty]   = useState(false);
  const [savingActual, setSavingActual] = useState(false);
  const [actualSaved, setActualSaved]   = useState(false);
  // Session-local override — populated after each submit so same-session cross-day suggestions stay fresh
  const [sessionPrev, setSessionPrev]   = useState({});
  const [dismissed, setDismissed]       = useState(() => new Set());
  const [ratings, setRatings]           = useState({ exercises: {}, plans: {} });

  // Therapist-defined planned session RPE for the selected day
  const [plannedRpe, setPlannedRpe] = useState(null);

  // Derive previous values from server reports (reliable across weeks/devices/sessions)
  const prevByName = buildPrevByName(reports);

  // Merge: prefer more recent of server data vs same-session override
  function getPrev(name) {
    const server  = prevByName[name];
    const session = sessionPrev[name];
    if (!server && !session) return null;
    if (!server) return session;
    if (!session) return server;
    return session.date >= server.date ? session : server;
  }

  const weekStart = sundayOfWeekOffset(weekOffset);
  const weekDays  = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart); d.setDate(d.getDate() + i); return d;
  });

  const dayKey = dateToKey(selectedDate);
  const dayDateStr = selectedDate.toISOString().split('T')[0];
  const dayExercises = exercises.filter(e => e.day_key === dayKey);

  // Group by type
  const groups = {};
  dayExercises.forEach(ex => {
    if (!groups[ex.type]) groups[ex.type] = [];
    groups[ex.type].push(ex);
  });

  // Reset per-day UI state when date changes
  useEffect(() => {
    setDismissed(new Set());
    setActualDirty(false);
    setActualSaved(false);
    setWorkoutSaved(false);
  }, [dayDateStr]);

  // Hydrate actualData from server-persisted report on day change.
  // This ensures sets/reps/weight survive page reloads and work across devices.
  // Only fills in entries that are absent from localStorage — preserving any
  // in-progress edits the patient hasn't saved yet.
  useEffect(() => {
    const report = reports.find(r => r.day_key === dayKey);
    if (!report?.session_data || Object.keys(report.session_data).length === 0) return;
    setActualData(prev => {
      const next = { ...prev };
      let changed = false;
      Object.entries(report.session_data).forEach(([instId, data]) => {
        const k = `${dayDateStr}_${instId}`;
        // Server wins only when localStorage has nothing for this entry on this day.
        // If the patient has already typed something (even unsaved), leave it alone.
        if (data.set_data?.length > 0) {
          // Progressive — hydrate if patient hasn't interacted at all yet
          if (!prev[k]?.set_data) {
            next[k] = { ...prev[k], set_data: data.set_data };
            changed = true;
          }
        } else if (!prev[k]?.sets && !prev[k]?.reps && !prev[k]?.weight) {
          if (data.sets || data.reps || data.weight) {
            next[k] = { sets: data.sets || '', reps: data.reps || '', weight: data.weight || '' };
            changed = true;
          }
        }
      });
      if (!changed) return prev; // avoid unnecessary re-render + localStorage write
      saveActual(next);
      return next;
    });
  }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // `reports` and `dayDateStr` are accessed via closure at effect-run time;
  // omitting them from deps is intentional — we re-hydrate only on day navigation,
  // not on every reports prop update (which could overwrite in-progress edits).

  // Pre-fill planned values into set_data for progressive exercises that haven't been touched yet.
  // This makes planned values appear as editable content (not just placeholder text).
  useEffect(() => {
    const progressiveExercises = dayExercises.filter(ex => ex.type === 'resistance' && ex.set_overrides);
    if (!progressiveExercises.length) return;
    setActualData(prev => {
      const next = { ...prev };
      let changed = false;
      progressiveExercises.forEach(ex => {
        const k = `${dayDateStr}_${ex.instance_id}`;
        if (prev[k]?.set_data) return; // already has data — don't overwrite
        const setOvr = (() => { try { return JSON.parse(ex.set_overrides); } catch { return []; } })();
        if (!setOvr.length) return;
        next[k] = { ...(prev[k] || {}), set_data: setOvr.map(s => ({ reps: s.reps || '', weight: s.weight || '' })) };
        changed = true;
      });
      if (!changed) return prev;
      saveActual(next);
      return next;
    });
  }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch therapist-defined planned RPE for this day
  useEffect(() => {
    if (!patient) return;
    api.get(`/exercises/${patient.id}/day-plan/${dayKey}`)
      .then(r => setPlannedRpe(r.data.planned_rpe ?? null))
      .catch(() => setPlannedRpe(null));
  }, [patient.id, dayKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load exercise and plan ratings
  useEffect(() => {
    if (!patient) return;
    api.get(`/ratings/${patient.id}`)
      .then(r => setRatings(r.data || { exercises: {}, plans: {} }))
      .catch(() => setRatings({ exercises: {}, plans: {} }));
  }, [patient.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Open the timer. Called from the tap itself, so the phone allows the sound at the end.
  function startTimer(title, steps) {
    if (!onStartTimer || !steps.length) return;
    unlockAudio();
    speak(steps[0].say);
    onStartTimer({ id: Date.now(), title, steps });
  }

  // Strength exercise given as time: Work → Rest → Work … for each set (no rest after the last)
  function workSteps(ex, setCount) {
    const work = parseDuration(ex.duration, 'rest');
    if (!work) return [];
    const rest = parseDuration(ex.rest || ex.rest_seconds, 'rest');
    const n = Math.min(20, Math.max(1, setCount || parseInt(ex.sets, 10) || 1));
    const steps = [];
    for (let i = 1; i <= n; i++) {
      steps.push({ label: 'Work', seconds: work, say: 'Work', set: i, sets: n });
      if (rest && i < n) steps.push({ label: `Rest · set ${i + 1} next`, seconds: rest, say: 'Rest', set: i, sets: n });
    }
    return steps;
  }

  function setCountOf(ex) {
    if (!ex.set_overrides) return 0;
    try { return JSON.parse(ex.set_overrides).length; } catch { return 0; }
  }

  // Start a strength exercise's Work / Rest sets; the following timed exercises are offered next.
  function startWorkFrom(list, ex) {
    const timed = list
      .map(e => ({ title: e.name, steps: workSteps(e, setCountOf(e)), id: e.instance_id }))
      .filter(t => t.steps.length);
    const at = timed.findIndex(t => t.id === ex.instance_id);
    if (at < 0) return;
    const [first, ...rest] = timed.slice(at);
    if (!onStartTimer) return;
    unlockAudio();
    speak(first.steps[0].say);
    onStartTimer({ id: Date.now(), title: first.title, steps: first.steps, queue: rest.map(({ title, steps }) => ({ title, steps })) });
  }

  function toggleDone(instId) {
    const k = `${dayDateStr}_${instId}`;
    const next = { ...done, [k]: !done[k] };
    setDone(next);
    saveDone(next);
  }

  function isDone(instId) { return !!done[`${dayDateStr}_${instId}`]; }

  function setTypeRpe(type, val) {
    const k = `${dayDateStr}_${type}`;
    const next = { ...sessionRpe, [k]: val };
    setSessionRpe(next);
    saveSRpe(next);
  }
  function getTypeRpe(type) { return sessionRpe[`${dayDateStr}_${type}`] ?? ''; }

  function getActual(instId, field) { return actualData[`${dayDateStr}_${instId}`]?.[field] ?? ''; }
  function setActual(instId, field, val) {
    const k = `${dayDateStr}_${instId}`;
    const next = { ...actualData, [k]: { ...actualData[k], [field]: val } };
    setActualData(next);
    saveActual(next);
    setActualDirty(true);
    setActualSaved(false);
  }

  // Per-set actual helpers (for progressive sets)
  function getActualSet(instId, setIdx, field) {
    return actualData[`${dayDateStr}_${instId}`]?.set_data?.[setIdx]?.[field] ?? '';
  }
  function setActualSet(instId, setIdx, field, val) {
    const k = `${dayDateStr}_${instId}`;
    const prev = actualData[k] || {};
    const set_data = [...(prev.set_data || [])];
    set_data[setIdx] = { ...set_data[setIdx], [field]: val };
    const next = { ...actualData, [k]: { ...prev, set_data } };
    setActualData(next);
    saveActual(next);
    setActualDirty(true);
    setActualSaved(false);
  }
  function addActualSet(instId) {
    const k = `${dayDateStr}_${instId}`;
    const prev = actualData[k] || {};
    const set_data = [...(prev.set_data || []), { reps: '', weight: '', added: true }];
    const next = { ...actualData, [k]: { ...prev, set_data } };
    setActualData(next);
    saveActual(next);
    setActualDirty(true);
    setActualSaved(false);
  }
  function removeActualSet(instId, idx) {
    const k = `${dayDateStr}_${instId}`;
    const prev = actualData[k] || {};
    const set_data = (prev.set_data || []).filter((_, i) => i !== idx);
    const next = { ...actualData, [k]: { ...prev, set_data } };
    setActualData(next);
    saveActual(next);
    setActualDirty(true);
    setActualSaved(false);
  }

  // Build session_data entry for any exercise (handles resistance uniform/progressive and aerobic/other)
  function buildExSessionData(ex) {
    const actual_rpe = getActual(ex.instance_id, 'actual_rpe') || '';
    const p_rpe = (ex.rpe != null && ex.rpe !== '') ? Number(ex.rpe) : null;
    const rpeFields = { ...(p_rpe != null && { p_rpe }), ...(actual_rpe && { actual_rpe }) };

    // Aerobic / other — only include if patient logged actual RPE
    if (ex.type !== 'resistance') {
      if (!actual_rpe) return null;
      return { name: ex.name, ...rpeFields };
    }

    const setOvr = ex.set_overrides
      ? (() => { try { return JSON.parse(ex.set_overrides); } catch { return []; } })()
      : [];
    if (setOvr.length > 0) {
      const existingSetData = actualData[`${dayDateStr}_${ex.instance_id}`]?.set_data || [];
      const maxPlanned = setOvr.length;
      const totalActual = existingSetData.length;
      const set_data = [];

      for (let pi = 0; pi < maxPlanned; pi++) {
        if (pi < totalActual && !existingSetData[pi]?.added) {
          set_data.push({
            reps:   existingSetData[pi]?.reps   ?? '',
            weight: existingSetData[pi]?.weight ?? '',
          });
        } else if (pi >= totalActual) {
          set_data.push({ removed: true });
        }
      }

      existingSetData.filter(s => s.added).forEach(s => {
        set_data.push({ reps: s.reps || '', weight: s.weight || '', added: true });
      });

      const hasAnyData = set_data.some(s => s.removed || s.added || s.reps || s.weight);
      if (!hasAnyData && !actual_rpe) return null;
      return { name: ex.name, set_data, p_set_overrides: setOvr, ...rpeFields };
    }
    const sets   = getActual(ex.instance_id, 'sets');
    const reps   = getActual(ex.instance_id, 'reps');
    const weight = getActual(ex.instance_id, 'weight');
    if (!sets && !reps && !weight && !actual_rpe) return null;
    return { name: ex.name, sets, reps, weight, p_sets: ex.sets || '', p_reps: ex.reps || '', p_weight: ex.weight || '', ...rpeFields };
  }

  async function submitActualData() {
    setSavingActual(true);
    try {
      const sessionData = {};
      dayExercises.forEach(ex => {
        const entry = buildExSessionData(ex);
        if (entry) sessionData[ex.instance_id] = entry;
      });
      await api.post(`/reports/${patient.id}`, { day_key: dayKey, session_data: sessionData });
      const nextSession = { ...sessionPrev };
      Object.values(sessionData).forEach(ex => {
        if (!ex.set_data) nextSession[ex.name] = { sets: ex.sets, reps: ex.reps, weight: ex.weight, date: dayDateStr };
      });
      setSessionPrev(nextSession);
      setActualDirty(false);
      setActualSaved(true);
    } catch (e) {
      alert('Error saving: ' + (e.response?.data?.error || e.message));
    } finally {
      setSavingActual(false);
    }
  }

  async function submitWorkoutReport() {
    setSavingReport(true);
    setWorkoutSaved(false);
    try {
      const dayTypes = Object.keys(groups);

      const daySessionRpe = Object.fromEntries(
        Object.entries(sessionRpe).filter(([key, value]) => {
          if (!key.startsWith(`${dayDateStr}_`)) return false;
          const type = key.replace(`${dayDateStr}_`, '');
          if (!dayTypes.includes(type)) return false;
          if (value === '' || value == null) return false;
          return true;
        })
      );

      // Build session_data: per-exercise actual data for all exercise types
      const sessionData = {};
      dayExercises.forEach(ex => {
        const entry = buildExSessionData(ex);
        if (entry) sessionData[ex.instance_id] = entry;
      });

      await api.post(`/reports/${patient.id}`, {
        day_key: dayKey,
        session_rpe: daySessionRpe,
        ...(Object.keys(sessionData).length > 0 && { session_data: sessionData }),
      });

      if (Object.keys(sessionData).length > 0) {
        const nextSession = { ...sessionPrev };
        Object.values(sessionData).forEach(ex => {
          if (!ex.set_data) nextSession[ex.name] = { sets: ex.sets, reps: ex.reps, weight: ex.weight, date: dayDateStr };
        });
        setSessionPrev(nextSession);
        // Mark actual data as saved so the "Send" banner clears too
        setActualDirty(false);
        setActualSaved(true);
      }

      setWorkoutSaved(true);
    } catch (e) {
      alert('Error saving workout report: ' + (e.response?.data?.error || e.message));
    } finally {
      setSavingReport(false);
    }
  }

  const totalExercises = dayExercises.length;
  const doneCount = dayExercises.filter(ex => isDone(ex.instance_id)).length;
  const pct = totalExercises > 0 ? Math.round((doneCount / totalExercises) * 100) : 0;

  function hasAny(date) { return exercises.some(e => e.day_key === dateToKey(date)); }

  // Same-calendar-week Sunday (used to gate suggestions to current week only)
  const thisWeekSunTime = weekSunday(new Date(dayDateStr)).getTime();

  // Suggest only when: same calendar week as the previous entry, different day, no values entered yet today
  // Progressive exercises are excluded — they have per-set plans that don't map to simple suggestions
  const suggestions = dayExercises.filter(ex => {
    if (ex.type !== 'resistance') return false;
    if (ex.set_overrides) return false; // has progressive sets — skip
    const prev = getPrev(ex.name);
    if (!prev) return false;
    // Must be a different day
    if (prev.date === dayDateStr) return false;
    // Must be within the same calendar week (Sun–Sat)
    if (weekSunday(new Date(prev.date)).getTime() !== thisWeekSunTime) return false;
    if (dismissed.has(ex.instance_id)) return false;
    if (!prev.sets && !prev.reps && !prev.weight) return false;
    // Only suggest if patient hasn't typed anything for today
    return !getActual(ex.instance_id, 'sets') && !getActual(ex.instance_id, 'reps') && !getActual(ex.instance_id, 'weight');
  });

  async function applySuggestions() {
    let next = { ...actualData };
    suggestions.forEach(ex => {
      const prev = getPrev(ex.name);
      const k = `${dayDateStr}_${ex.instance_id}`;
      next[k] = { sets: prev.sets || '', reps: prev.reps || '', weight: prev.weight || '' };
    });
    setActualData(next);
    saveActual(next);
    setSavingActual(true);
    try {
      const sessionData = {};
      suggestions.forEach(ex => {
        const prev = getPrev(ex.name);
        sessionData[ex.instance_id] = {
          name: ex.name,
          sets: prev.sets || '', reps: prev.reps || '', weight: prev.weight || '',
          p_sets: ex.sets || '', p_reps: ex.reps || '', p_weight: ex.weight || '',
        };
      });
      await api.post(`/reports/${patient.id}`, { day_key: dayKey, session_data: sessionData });
      const nextSession = { ...sessionPrev };
      Object.values(sessionData).forEach(ex => {
        nextSession[ex.name] = { sets: ex.sets, reps: ex.reps, weight: ex.weight, date: dayDateStr };
      });
      setSessionPrev(nextSession);
      setDismissed(prev => new Set([...prev, ...suggestions.map(e => e.instance_id)]));
      setActualSaved(true);
      setActualDirty(false);
    } catch (e) {
      alert('Error: ' + (e.response?.data?.error || e.message));
    } finally {
      setSavingActual(false);
    }
  }

  function dismissSuggestions() {
    setDismissed(prev => new Set([...prev, ...suggestions.map(e => e.instance_id)]));
  }

  // ── Exercise / plan rating helpers ────────────────────────────────────────
  function getExRating(name) {
    return ratings.exercises[(name || '').trim().toLowerCase()] || null;
  }

  function toggleExRating(name, liked) {
    const norm = (name || '').trim().toLowerCase();
    const current = ratings.exercises[norm];
    const newLiked = current === (liked ? 'liked' : 'disliked') ? null : liked;
    setRatings(prev => ({
      ...prev,
      exercises: newLiked === null
        ? Object.fromEntries(Object.entries(prev.exercises).filter(([k]) => k !== norm))
        : { ...prev.exercises, [norm]: newLiked ? 'liked' : 'disliked' },
    }));
    api.post(`/ratings/${patient.id}/exercise`, { name, liked: newLiked }).catch(console.error);
  }

  function getPlanRating() {
    return ratings.plans[String(dayKey)] || null;
  }

  function togglePlanRating(liked) {
    const current = ratings.plans[String(dayKey)];
    const newLiked = current === (liked ? 'liked' : 'disliked') ? null : liked;
    setRatings(prev => ({
      ...prev,
      plans: newLiked === null
        ? Object.fromEntries(Object.entries(prev.plans).filter(([k]) => k !== String(dayKey)))
        : { ...prev.plans, [String(dayKey)]: newLiked ? 'liked' : 'disliked' },
    }));
    api.post(`/ratings/${patient.id}/plan`, { day_key: dayKey, liked: newLiked }).catch(console.error);
  }

  return (
    <div>
      {/* Patient hero */}
      <div className="p-hero">
        <div>
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 2 }}>{patient.name}</div>
          {patient.diagnosis && <div style={{ fontSize: 13, opacity: 0.85 }}>{patient.diagnosis}</div>}
        </div>
        {totalExercises > 0 && (
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 26, fontWeight: 800 }}>{pct}%</div>
            <div style={{ fontSize: 12, opacity: 0.8 }}>{doneCount}/{totalExercises} done</div>
          </div>
        )}
      </div>

      {/* Week nav */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <button className="icon-btn" onClick={() => setWeekOffset(o => o - 1)}>◀</button>
        <div style={{ flex: 1, display: 'flex', gap: 6, overflow: 'auto', paddingBottom: 2 }}>
          {weekDays.map(d => {
            const k = dateToKey(d);
            const isToday = isSameDay(d, today());
            const isSelected = isSameDay(d, selectedDate);
            const hasPlan = hasAny(d);
            return (
              <button key={k} className={`pday-tab${isSelected ? ' active' : ''}`} onClick={() => setSelectedDate(d)}
                style={{ whiteSpace: 'nowrap', position: 'relative' }}
              >
                {DAYS[d.getDay()].slice(0, 3)} {d.getDate()}
                {isToday && <span style={{ fontSize: 8 }}> •</span>}
                {hasPlan && !isSelected && <span className="rdot" />}
              </button>
            );
          })}
        </div>
        <button className="icon-btn" onClick={() => setWeekOffset(o => o + 1)}>▶</button>
      </div>

      {/* Progress bar */}
      {totalExercises > 0 && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ height: 6, background: 'var(--gray-100)', borderRadius: 6, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${pct}%`, background: pct === 100 ? 'var(--green-l)' : 'var(--blue)', borderRadius: 6, transition: 'width .3s' }} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 4 }}>
            {isSameDay(selectedDate, today()) ? 'Today' : fmtDate(selectedDate)} — {pct === 100 ? '🎉 All done!' : `${doneCount} of ${totalExercises} completed`}
          </div>
        </div>
      )}

      {/* ── Exercise plan ─────────────────────────────────────────────────── */}
      {dayExercises.length === 0 ? (
        <div className="empty">
          <div className="empty-icon">🌿</div>
          <div>No exercises scheduled for this day.</div>
        </div>
      ) : (
        Object.entries(groups).map(([type, exs]) => {
          const meta = TYPE_META[type];
          const BODY_ORDER = ['רגליים', 'חזה', 'גב', 'כתפיים', 'יד קדמית', 'יד אחורית', 'בטן'];

          const sortedExs =
            type === 'resistance'
              ? [...exs].sort((a, b) => {
                  const ai = BODY_ORDER.indexOf(a.body_area || '');
                  const bi = BODY_ORDER.indexOf(b.body_area || '');
                  const aIndex = ai === -1 ? 999 : ai;
                  const bIndex = bi === -1 ? 999 : bi;
                  return aIndex - bIndex;
                })
              : exs;
          // Strength exercises given as work time instead of reps get a "Work" column
          const hasWork = type === 'resistance' && sortedExs.some(e => parseDuration(e.duration, 'rest'));
          const span = hasWork ? 10 : 9;

          return (
            <div key={type} style={{ marginBottom: 24 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span style={{ fontSize: 16 }}>{meta.icon}</span>
                <span style={{ fontWeight: 700, color: meta.color }}>{meta.label}</span>
              </div>

              {type === 'resistance' ? (
                <>
                  {/* Suggestion banner — previous session values */}
                  {suggestions.length > 0 && (
                    <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '12px 14px', marginBottom: 10 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: '#92400e', marginBottom: 8 }}>
                        💡 Based on your last session:
                      </div>
                      {suggestions.map(ex => {
                        const prev = getPrev(ex.name);
                        const parts = [prev.sets && `${prev.sets} sets`, prev.reps && `${prev.reps} reps`, prev.weight && prev.weight].filter(Boolean);
                        const dateLabel = new Date(prev.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
                        return (
                          <div key={ex.instance_id} style={{ fontSize: 13, color: '#78350f', marginBottom: 3 }}>
                            <strong>{ex.name}:</strong> {parts.join(' × ')}
                            <span style={{ fontSize: 11, color: '#a16207', marginLeft: 6 }}>({dateLabel})</span>
                          </div>
                        );
                      })}
                      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                        <button className="btn" onClick={applySuggestions} disabled={savingActual}
                          style={{ background: '#d97706', color: '#fff', padding: '6px 16px', fontSize: 13 }}>
                          {savingActual ? 'Applying…' : '✓ Apply & send to therapist'}
                        </button>
                        <button className="btn" onClick={dismissSuggestions}
                          style={{ background: 'var(--gray-100)', color: 'var(--gray-600)', padding: '6px 16px', fontSize: 13 }}>
                          Keep original
                        </button>
                      </div>
                    </div>
                  )}
                  <div style={{ overflowX: 'auto' }}>
                    <table className="resistance-table">
                      <thead>
                        <tr>
                          <th></th>
                          <th>Exercise</th>
                          <th>Body</th>
                          <th>Sets ✏️</th>
                          <th>Reps ✏️</th>
                          <th>Weight ✏️</th>
                          {hasWork && <th>Work</th>}
                          <th>Rest</th>
                          <th>Equipment</th>
                          <th>Target RPE</th>
                          <th>Done</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sortedExs.map((ex, index) => {
                          const done_ = isDone(ex.instance_id);
                          const prev = sortedExs[index - 1];
                          const newBodySection = !prev || prev.body_area !== ex.body_area;
                          const setOvr = ex.set_overrides
                            ? (() => { try { return JSON.parse(ex.set_overrides); } catch { return []; } })()
                            : [];

                          return (
                            <Fragment key={ex.instance_id}>
                              {newBodySection && ex.body_area && (
                                <tr className="body-group">
                                  <td colSpan={span + 1}>{ex.body_area}</td>
                                </tr>
                              )}

                              <tr className={done_ ? 'done' : ''}>
                                <td style={{ width: 60 }}>
                                  <button className="p-ex-icon-btn" onClick={() => setLightbox(ex)}>
                                    {ex.img_data || ex.img_url ? (
                                      <img src={ex.img_data || ex.img_url} alt={ex.name}
                                        style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover' }} />
                                    ) : (
                                      <div className="ex-icon" style={{ background: meta.bg, color: meta.color, width: 44, height: 44 }}>
                                        {ex.image || meta.icon}
                                      </div>
                                    )}
                                  </button>
                                </td>

                                <td style={{ fontWeight: 700, minWidth: 180 }}>
                                  <div>{ex.name}</div>
                                  {ex.description && (
                                    <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 4 }}>{ex.description}</div>
                                  )}
                                  {ex.link && (
                                    <div style={{ marginTop: 4 }}>
                                      <a href={ex.link} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: 'var(--blue)' }}>
                                        🔗 Reference
                                      </a>
                                    </div>
                                  )}
                                  <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                                    {[true, false].map(liked => {
                                      const active = getExRating(ex.name) === (liked ? 'liked' : 'disliked');
                                      return (
                                        <button
                                          key={liked ? 'up' : 'down'}
                                          onClick={e => { e.stopPropagation(); toggleExRating(ex.name, liked); }}
                                          style={{
                                            background: active ? (liked ? '#dcfce7' : '#fee2e2') : 'var(--gray-100)',
                                            border: `1px solid ${active ? (liked ? '#86efac' : '#fca5a5') : 'var(--gray-200)'}`,
                                            borderRadius: 6, padding: '2px 7px', cursor: 'pointer', fontSize: 13,
                                          }}
                                          title={liked ? 'Like this exercise' : 'Dislike this exercise'}
                                        >{liked ? '👍' : '👎'}</button>
                                      );
                                    })}
                                  </div>
                                </td>

                                <td>{ex.body_area || '-'}</td>
                                <td>
                                  {setOvr.length > 0
                                    ? <span style={{ color: 'var(--gray-400)', fontSize: 13 }}>{ex.sets || '—'}</span>
                                    : <input className="actual-input" type="text" inputMode="numeric"
                                        value={getActual(ex.instance_id, 'sets')}
                                        onChange={e => setActual(ex.instance_id, 'sets', e.target.value)}
                                        placeholder={ex.sets || '—'} />
                                  }
                                </td>
                                <td>
                                  {setOvr.length > 0
                                    ? <span style={{ color: 'var(--gray-400)', fontSize: 12 }}>per set ↑</span>
                                    : <input className="actual-input" type="text" inputMode="numeric"
                                        value={getActual(ex.instance_id, 'reps')}
                                        onChange={e => setActual(ex.instance_id, 'reps', e.target.value)}
                                        placeholder={ex.reps || '—'} />
                                  }
                                </td>
                                <td>
                                  {setOvr.length > 0
                                    ? <span style={{ color: 'var(--gray-400)', fontSize: 12 }}>per set ↑</span>
                                    : <input className="actual-input" type="text"
                                        value={getActual(ex.instance_id, 'weight')}
                                        onChange={e => setActual(ex.instance_id, 'weight', e.target.value)}
                                        placeholder={ex.weight || '—'} />
                                  }
                                </td>
                                {hasWork && (
                                  <td>
                                    {(() => {
                                      const steps = workSteps(ex, setOvr.length);
                                      if (!steps.length) return '-';
                                      const n = steps[0].sets;
                                      return (
                                        <button className="timer-chip" title="Start work / rest timer"
                                          onClick={() => startWorkFrom(sortedExs, ex)}>
                                          ▶ {n > 1 ? `${n} × ` : ''}{ex.duration}
                                        </button>
                                      );
                                    })()}
                                  </td>
                                )}
                                <td>
                                  {(() => {
                                    const restText = ex.rest || ex.rest_seconds;
                                    const restSec = parseDuration(restText, 'rest');
                                    if (!restSec) return restText || '-';
                                    return (
                                      <button className="timer-chip rest" title="Start rest timer"
                                        onClick={() => startTimer(ex.name, [{ label: 'Rest between sets', seconds: restSec, say: 'Rest' }])}>
                                        ⏱ {restText}
                                      </button>
                                    );
                                  })()}
                                </td>
                                <td>{ex.equipment || '-'}</td>
                                <td>{ex.rpe ?? '-'}</td>

                                <td>
                                  <button className={`check-btn${done_ ? ' done' : ''}`} onClick={() => toggleDone(ex.instance_id)}>
                                    {done_ ? '✓' : '○'}
                                  </button>
                                </td>
                              </tr>

                              {setOvr.length > 0 && (() => {
                                const actualSetData = actualData[`${dayDateStr}_${ex.instance_id}`]?.set_data || [];
                                // Show all current actual rows (planned sets that weren't removed, plus extras)
                                return (
                                  <tr className="resistance-extra">
                                    <td></td>
                                    <td colSpan={span} style={{ paddingTop: 8, paddingBottom: 10 }}>
                                      {actualSetData.map((s, i) => {
                                        const planned = setOvr[i]; // undefined for added sets
                                        return (
                                          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                                            <span style={{ fontWeight: 700, color: 'var(--gray-700)', minWidth: 44, fontSize: 13 }}>Set {i + 1}</span>
                                            <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>reps:</span>
                                            <input className="actual-input" type="text" inputMode="numeric"
                                              value={s.reps ?? ''}
                                              onChange={e => setActualSet(ex.instance_id, i, 'reps', e.target.value)}
                                              placeholder={planned?.reps || '—'}
                                              style={{ width: 60 }} />
                                            <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>weight:</span>
                                            <input className="actual-input" type="text"
                                              value={s.weight ?? ''}
                                              onChange={e => setActualSet(ex.instance_id, i, 'weight', e.target.value)}
                                              placeholder={planned?.weight || '—'}
                                              style={{ width: 80 }} />
                                            <button
                                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--gray-400)', fontSize: 18, padding: '0 4px', lineHeight: 1 }}
                                              title="Remove set"
                                              onClick={() => removeActualSet(ex.instance_id, i)}
                                            >×</button>
                                          </div>
                                        );
                                      })}
                                      <button
                                        style={{ fontSize: 12, color: 'var(--blue)', background: 'none', border: '1px dashed var(--gray-300)', borderRadius: 6, padding: '3px 10px', cursor: 'pointer', marginTop: 2 }}
                                        onClick={() => addActualSet(ex.instance_id)}
                                      >+ Add set</button>
                                    </td>
                                  </tr>
                                );
                              })()}

                              {ex.notes && (
                                <tr className="resistance-extra">
                                  <td></td>
                                  <td colSpan={span} style={{ fontSize: 13, color: 'var(--gray-500)' }}>📝 {ex.notes}</td>
                                </tr>
                              )}

                              {ex.rpe != null && ex.rpe !== '' && (
                                <tr className="resistance-extra">
                                  <td></td>
                                  <td colSpan={span} style={{ paddingTop: 6, paddingBottom: 8 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                                      <span style={{
                                        fontSize: 12, fontWeight: 700, color: '#166534',
                                        background: '#f0fdf4', border: '1px solid #bbf7d0',
                                        borderRadius: 8, padding: '2px 10px',
                                      }}>
                                        🎯 Target RPE: {ex.rpe} – {RPE[ex.rpe]}
                                      </span>
                                      <span style={{ fontSize: 12, color: 'var(--gray-500)' }}>Your RPE:</span>
                                      <input
                                        className="actual-input"
                                        type="number" min="1" max="10"
                                        value={getActual(ex.instance_id, 'actual_rpe')}
                                        onChange={e => setActual(ex.instance_id, 'actual_rpe', e.target.value)}
                                        placeholder="1–10"
                                        style={{ width: 54 }}
                                      />
                                      {getActual(ex.instance_id, 'actual_rpe') && (
                                        <span style={{ fontSize: 12, color: 'var(--gray-600)' }}>
                                          {RPE[getActual(ex.instance_id, 'actual_rpe')]}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Send exercise updates button — appears when patient edits any value */}
                  {(actualDirty || actualSaved) && (
                    <div style={{ marginTop: 10 }}>
                      {actualDirty && (
                        <button className="btn" onClick={submitActualData} disabled={savingActual}
                          style={{ width: '100%', background: '#1d4ed8', color: '#fff' }}>
                          {savingActual ? 'Sending…' : '📤 Send updated sets / reps / weight to therapist'}
                        </button>
                      )}
                      {actualSaved && !actualDirty && (
                        <div style={{ background: '#ecfdf5', border: '1px solid #86efac', borderRadius: 10, padding: '10px 14px', color: '#166534', fontSize: 13, fontWeight: 600 }}>
                          ✔ Exercise data sent to your therapist
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                sortedExs.map(ex => {
                  const done_ = isDone(ex.instance_id);
                  const intervals = ex.intervals
                    ? (() => { try { return JSON.parse(ex.intervals); } catch { return []; } })()
                    : [];
                  const aerEquip = ex.aerobic_equipment
                    ? (() => { try { return JSON.parse(ex.aerobic_equipment); } catch { return null; } })()
                    : null;
                  const equipLabels = aerEquip ? [
                    ...aerEquip.selected,
                    ...(aerEquip.other ? [`Other: ${aerEquip.other}`] : []),
                  ] : [];

                  const hasIntens  = intervals.some(r => r.intensity);
                  const hasDur     = intervals.some(r => r.duration);
                  const hasRpe     = intervals.some(r => r.rpe != null && r.rpe !== '');
                  const hasHR      = intervals.some(r => r.target_hr);
                  const hasEquip   = intervals.some(r => r.equipment);
                  const hasIncline = intervals.some(r => r.incline);
                  const hasSpeed   = intervals.some(r => r.speed);
                  const hasDesc    = intervals.some(r => r.description);
                  const durSec     = parseDuration(ex.duration, 'min');
                  const restSec    = parseDuration(ex.rest, 'rest');
                  const ivSteps    = intervalSteps(intervals);
                  const ivTotal    = ivSteps.reduce((sum, st) => sum + st.seconds, 0);
                  // Start at a given interval row and carry on through the rest
                  const startIntervalsFrom = rowIdx =>
                    startTimer(ex.name, ivSteps.filter(st => st.row >= rowIdx).map(({ label, seconds, say }) => ({ label, seconds, say })));

                  return (
                    <div key={ex.instance_id} className={`pt-card${done_ ? ' done' : ''}`}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 16px' }}>
                        <button className="p-ex-icon-btn" onClick={() => setLightbox(ex)}>
                          {ex.img_data || ex.img_url ? (
                            <img src={ex.img_data || ex.img_url} alt={ex.name}
                              style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover' }} />
                          ) : (
                            <div className="ex-icon" style={{ background: meta.bg, color: meta.color, width: 44, height: 44 }}>
                              {ex.image || meta.icon}
                            </div>
                          )}
                        </button>

                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 15 }}>{ex.name}</div>
                          {ex.description && (
                            <div style={{ fontSize: 13, color: 'var(--gray-500)', marginTop: 1 }}>
                              {ex.description}
                            </div>
                          )}
                          <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                            {ex.duration && (durSec && ivSteps.length === 0
                              ? <button className="timer-chip" title="Start timer"
                                  onClick={() => startTimer(ex.name, [{ label: 'Exercise time', seconds: durSec, say: 'Start' }])}>
                                  ▶ {ex.duration}
                                </button>
                              : <span style={{ fontSize: 12, color: 'var(--gray-600)' }}>⏱ {ex.duration}</span>)}
                            {restSec > 0 && (
                              <button className="timer-chip rest" title="Start rest timer"
                                onClick={() => startTimer(ex.name, [{ label: 'Rest', seconds: restSec, say: 'Rest' }])}>
                                ⏱ Rest {ex.rest}
                              </button>
                            )}
                            {ex.distance  && <span style={{ fontSize: 12, color: 'var(--gray-600)' }}>📍 {ex.distance}</span>}
                            {ex.speed     && <span style={{ fontSize: 12, color: 'var(--gray-600)' }}>💨 {ex.speed}</span>}
                            {ex.equipment && <span style={{ fontSize: 12, color: 'var(--gray-600)' }}>🔧 {ex.equipment}</span>}
                            {equipLabels.map(label => (
                              <span key={label} style={{
                                fontSize: 11, background: '#f0f9ff', color: '#0369a1',
                                border: '1px solid #bae6fd', borderRadius: 8,
                                padding: '1px 7px', fontWeight: 500, whiteSpace: 'nowrap',
                              }}>{label}</span>
                            ))}
                            {aerEquip?.incline && (
                              <span style={{
                                fontSize: 11, background: '#fafaf0', color: '#713f12',
                                border: '1px solid #fde68a', borderRadius: 8,
                                padding: '1px 7px', fontWeight: 600, whiteSpace: 'nowrap',
                              }}>⛰ {aerEquip.incline}</span>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          <button className={`check-btn${done_ ? ' done' : ''}`} onClick={() => toggleDone(ex.instance_id)}>
                            {done_ ? '✓' : '○'}
                          </button>
                          <div style={{ display: 'flex', gap: 4 }}>
                            {[true, false].map(liked => {
                              const active = getExRating(ex.name) === (liked ? 'liked' : 'disliked');
                              return (
                                <button
                                  key={liked ? 'up' : 'down'}
                                  onClick={() => toggleExRating(ex.name, liked)}
                                  style={{
                                    background: active ? (liked ? '#dcfce7' : '#fee2e2') : 'var(--gray-100)',
                                    border: `1px solid ${active ? (liked ? '#86efac' : '#fca5a5') : 'var(--gray-200)'}`,
                                    borderRadius: 6, padding: '2px 6px', cursor: 'pointer', fontSize: 12,
                                  }}
                                  title={liked ? 'Like this exercise' : 'Dislike this exercise'}
                                >{liked ? '👍' : '👎'}</button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {intervals.length > 0 && (
                        <div style={{ padding: '0 16px 14px', overflowX: 'auto' }}>
                          {ivSteps.length > 0 && (
                            <button className="timer-chip" style={{ marginBottom: 8, fontSize: 13, padding: '5px 12px' }}
                              onClick={() => startIntervalsFrom(0)}>
                              ▶ Start intervals ({ivSteps.length} · {formatSeconds(ivTotal)})
                            </button>
                          )}
                          <table className="interval-table" style={{ minWidth: 400 }}>
                            <thead>
                              <tr>
                                <th style={{ width: 24 }}>#</th>
                                {hasIntens  && <th>Intensity</th>}
                                {hasDur     && <th>Duration</th>}
                                {hasRpe     && <th>RPE</th>}
                                {hasHR      && <th>Heart Rate</th>}
                                {hasEquip   && <th>Equipment</th>}
                                {hasIncline && <th>Incline/Res.</th>}
                                {hasSpeed   && <th>Speed/Pace</th>}
                                {hasDesc    && <th>Note</th>}
                              </tr>
                            </thead>
                            <tbody>
                              {intervals.map((row, i) => (
                                <tr key={row.id || i}>
                                  <td style={{ fontWeight: 700, color: 'var(--gray-400)', textAlign: 'center' }}>{i + 1}</td>
                                  {hasIntens  && <td>{row.intensity || '—'}</td>}
                                  {hasDur     && <td>
                                    {ivSteps.some(st => st.row === i)
                                      ? <button className="timer-chip" title="Start from this interval" onClick={() => startIntervalsFrom(i)}>▶ {row.duration}</button>
                                      : (row.duration || '—')}
                                  </td>}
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
                      )}

                      {ex.rpe != null && ex.rpe !== '' && (
                        <div style={{ padding: '0 16px 12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                            <span style={{
                              fontSize: 12, fontWeight: 700, color: '#166534',
                              background: '#f0fdf4', border: '1px solid #bbf7d0',
                              borderRadius: 8, padding: '3px 12px',
                            }}>
                              🎯 Target RPE: {ex.rpe} – {RPE[ex.rpe]}
                            </span>
                            <span style={{ fontSize: 12, color: 'var(--gray-500)' }}>Your RPE:</span>
                            <input
                              className="actual-input"
                              type="number" min="1" max="10"
                              value={getActual(ex.instance_id, 'actual_rpe')}
                              onChange={e => setActual(ex.instance_id, 'actual_rpe', e.target.value)}
                              placeholder="1–10"
                              style={{ width: 54 }}
                            />
                            {getActual(ex.instance_id, 'actual_rpe') && (
                              <span style={{ fontSize: 12, color: 'var(--gray-600)' }}>
                                {RPE[getActual(ex.instance_id, 'actual_rpe')]}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {ex.notes && (
                        <div style={{ padding: '0 16px 12px', fontSize: 13, color: 'var(--gray-500)' }}>📝 {ex.notes}</div>
                      )}

                      {ex.link && (
                        <div style={{ padding: '0 16px 12px' }}>
                          <a href={ex.link} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: 'var(--blue)' }}>
                            🔗 Reference
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          );
        })
      )}

      {/* ── Therapist's planned session RPE ──────────────────────────────── */}
      {plannedRpe != null && (
        <div style={{
          marginTop: 20,
          padding: '16px 18px',
          background: '#f0fdf4',
          border: '1px solid #bbf7d0',
          borderRadius: 14,
        }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#166534', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 }}>
            🎯 Your therapist's planned session effort
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
            <span style={{ fontSize: 40, fontWeight: 800, color: '#16a34a', lineHeight: 1 }}>{plannedRpe}</span>
            <span style={{ fontSize: 17, fontWeight: 700, color: '#166534' }}>{RPE[plannedRpe]}</span>
          </div>
          <div style={{ fontSize: 12, color: '#15803d', marginTop: 6 }}>
            RPE {plannedRpe} / 10 — aim to keep your overall session effort at this level
          </div>
        </div>
      )}

      {/* ── Patient session RPE report ────────────────────────────────────── */}
      {dayExercises.length > 0 && (
        <div style={{ marginTop: 20 }}>
          {Object.entries(groups).map(([type]) => {
            const meta = TYPE_META[type];
            const typeRpe = getTypeRpe(type);
            return (
              <div key={type} className="metric-card" style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 13, fontWeight: 600, color: 'var(--gray-700)' }}>
                  Overall {meta.label} session RPE
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                  <input type="range" min={0} max={10} value={typeRpe || 0}
                    className={type === 'resistance' ? 'amber' : type === 'aerobic' ? 'blue' : 'green'}
                    onChange={e => setTypeRpe(type, +e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <span style={{ fontSize: 18, fontWeight: 800, color: 'var(--blue)', minWidth: 24 }}>{typeRpe || 0}</span>
                </div>
                {typeRpe !== '' && typeRpe != null && (
                  <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 2 }}>{RPE[typeRpe] || ''}</div>
                )}
              </div>
            );
          })}

          <div style={{ marginTop: 4 }}>
            <button
              className="btn"
              onClick={submitWorkoutReport}
              disabled={savingReport}
              style={{ width: '100%' }}
            >
              {savingReport ? 'Saving...' : 'Save workout report'}
            </button>
            {workoutSaved && (
              <div style={{
                marginTop: 12,
                background: '#ecfdf5',
                border: '1px solid #86efac',
                borderRadius: 12,
                padding: '12px 14px',
                color: '#166534',
              }}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>✔ Workout report saved</div>
                <div style={{ fontSize: 13 }}>Session RPE and exercise data saved.</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Plan rating ───────────────────────────────────────────────────── */}
      {dayExercises.length > 0 && (
        <div style={{
          marginTop: 24,
          padding: '16px 18px',
          background: '#fafafa',
          border: '1px solid var(--gray-200)',
          borderRadius: 14,
        }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--gray-700)', marginBottom: 12 }}>
            Did you like this training plan?
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            {[true, false].map(liked => {
              const active = getPlanRating() === (liked ? 'liked' : 'disliked');
              return (
                <button
                  key={liked ? 'up' : 'down'}
                  onClick={() => togglePlanRating(liked)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 7,
                    background: active ? (liked ? '#dcfce7' : '#fee2e2') : 'var(--gray-100)',
                    border: `1px solid ${active ? (liked ? '#86efac' : '#fca5a5') : 'var(--gray-200)'}`,
                    borderRadius: 10, padding: '8px 18px', cursor: 'pointer',
                    fontSize: 18, fontWeight: active ? 700 : 400,
                    transition: 'all .15s',
                  }}
                  title={liked ? 'I liked this plan' : 'I did not like this plan'}
                >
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

      {lightbox && <Lightbox exercise={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
}
