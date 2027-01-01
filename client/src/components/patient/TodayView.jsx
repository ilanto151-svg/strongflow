import { useState, useEffect, useRef, Fragment } from 'react';
import api from '../../utils/api';
import { DAYS, TYPE_META, RPE, BODY_AREA_ORDER, bodyAreaLabel, isSetType } from '../../constants';
import { dateToKey, keyToDate, sundayOfWeekOffset, weekSunday, today, isSameDay, fmtDate, currentWeekOffset } from '../../utils/calendar';
import Lightbox from '../shared/Lightbox';
import Ring from '../shared/Ring';
import { weekWorkouts } from '../../utils/weekCount';
import DayComplete from './DayComplete';
import WorkoutSummary from './WorkoutSummary';
import { timerMsOn } from '../../utils/timerTime';
import DailyReminder from './DailyReminder';
import FinishWorkout from './FinishWorkout';
import StrengthCard from './StrengthCard';
import AerobicCard from './AerobicCard';
import { speedKmh, round2 } from '../../utils/distance';
import { gpsSupported, gpsWanted, startGps, isMeasuring } from '../../utils/gpsTracker';
import { bestsFor, newRecords } from '../../utils/records';
import { targetForType } from '../../utils/rpeTargets';
import { parseDuration, formatSeconds } from '../../utils/duration';
import { unlockAudio, speak } from '../../utils/timerAlerts';
import { track } from '../../utils/usage';
import { queueReport, isWaiting, OUTBOX_EVENT } from '../../utils/outbox';
import { isNetworkError } from '../../utils/offlineCache';
import Icon from '../shared/Icon';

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
  const [sendError,    setSendError]    = useState('');
  // Sent with no internet: the report waits on this phone; redraw when it goes out
  const [, setOutboxTick] = useState(0);
  useEffect(() => {
    const redraw = () => setOutboxTick(t => t + 1);
    window.addEventListener(OUTBOX_EVENT, redraw);
    return () => window.removeEventListener(OUTBOX_EVENT, redraw);
  }, []);
  const [actualDirty, setActualDirty]   = useState(false);
  const [finishMode, setFinishMode]     = useState(null);   // null | 'workout' | 'checkin'
  // Reports sent from this phone in this session, by day_key (so the screen updates without a reload)
  const [sentByDay, setSentByDay]       = useState({});
  // "Not feeling well today" set on this phone just now (day_key -> true/false)
  const [unwellByDay, setUnwellByDay]   = useState({});
  const [unwellSaving, setUnwellSaving] = useState(false);
  const [unwellError, setUnwellError]   = useState('');
  // Session-local override — populated after each submit so same-session cross-day suggestions stay fresh
  const [sessionPrev, setSessionPrev]   = useState({});
  const [dismissed, setDismissed]       = useState(() => new Set());
  const [ratings, setRatings]           = useState({ exercises: {}, plans: {} });

  // Therapist-defined planned session RPE for the selected day
  const [plannedRpe, setPlannedRpe] = useState(null);
  const [plannedTypes, setPlannedTypes] = useState({});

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

  // Keep the chosen day in the middle of the day strip (it is wider than a phone screen)
  const dayStripRef = useRef(null);
  const tickedByHand = useRef(false); // set when the patient taps a Done button
  useEffect(() => {
    const strip = dayStripRef.current;
    const btn = strip && strip.querySelector('.pday-tab.active');
    if (!strip || !btn) return;
    strip.scrollLeft = btn.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2;
  }, [selectedDate, weekOffset]);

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
    setFinishMode(null);
  }, [dayDateStr]);

  // Checkmarks sent earlier (from any phone) come back from the server report.
  useEffect(() => {
    const report = reports.find(r => r.day_key === dayKey);
    if (!report?.session_data) return;
    setDone(prev => {
      const next = { ...prev };
      let changed = false;
      Object.entries(report.session_data).forEach(([instId, data]) => {
        const k = `${dayDateStr}_${instId}`;
        if (data?.done && next[k] === undefined) { next[k] = true; changed = true; }
      });
      if (!changed) return prev;
      saveDone(next);
      return next;
    });
  }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps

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
      .then(r => { setPlannedRpe(r.data.planned_rpe ?? null); setPlannedTypes(r.data.planned_rpe_types || {}); })
      .catch(() => { setPlannedRpe(null); setPlannedTypes({}); });
  }, [patient.id, dayKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load exercise and plan ratings
  useEffect(() => {
    if (!patient) return;
    api.get(`/ratings/${patient.id}`)
      .then(r => setRatings(r.data || { exercises: {}, plans: {} }))
      .catch(() => setRatings({ exercises: {}, plans: {} }));
  }, [patient.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Open the timer. Called from the tap itself, so the phone allows the sound at the end.
  const gpsKeyOf = ex => `${dayDateStr}_${ex.instance_id}`;

  function startTimer(title, steps, gpsKey) {
    if (!onStartTimer || !steps.length) return;
    unlockAudio();
    speak(steps[0].say);
    // A walk or run: GPS starts with the timer (same tap), and pauses and ends with it
    if (gpsKey && gpsSupported() && gpsWanted() && !isMeasuring(gpsKey)) startGps(gpsKey, { keepScreenOn: false });
    onStartTimer({ id: Date.now(), title, steps, gpsKey });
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
    tickedByHand.current = true;
    const k = `${dayDateStr}_${instId}`;
    const next = { ...done, [k]: !done[k] };
    track(next[k] ? 'exercise_done' : 'exercise_undone');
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
  }
  function addActualSet(instId) {
    const k = `${dayDateStr}_${instId}`;
    const prev = actualData[k] || {};
    const set_data = [...(prev.set_data || []), { reps: '', weight: '', added: true }];
    const next = { ...actualData, [k]: { ...prev, set_data } };
    setActualData(next);
    saveActual(next);
    setActualDirty(true);
  }
  function removeActualSet(instId, idx) {
    const k = `${dayDateStr}_${instId}`;
    const prev = actualData[k] || {};
    const set_data = (prev.set_data || []).filter((_, i) => i !== idx);
    const next = { ...actualData, [k]: { ...prev, set_data } };
    setActualData(next);
    saveActual(next);
    setActualDirty(true);
  }

  // Distance for the report: km, minutes and km/h only (no route). Time left empty = planned time.
  function distanceEntry(d, plannedDuration, exName) {
    const km = Number(d?.distance_km);
    if (!d || !(km > 0)) return null;
    const typedMin = Number(d.duration_min);
    const planned = parseDuration(plannedDuration, 'min');
    const min = typedMin > 0 ? typedMin : (planned ? Math.round(planned / 60) : null);
    const entry = {
      km: round2(km),
      ...(min && { min }),
      ...(min && { kmh: speedKmh(km, min) }),
      source: d.source === 'gps' ? 'gps' : 'typed',
    };
    // Personal bests this time (speed / distance / time), for "best" in the therapist's report
    const best = exName ? newRecords(entry, bestsFor(reports, exName, dayKey)) : [];
    return best.length ? { ...entry, best } : entry;
  }

  // Build session_data entry for any exercise (handles resistance uniform/progressive and aerobic/other)
  function buildExSessionData(ex) {
    const actual_rpe = getActual(ex.instance_id, 'actual_rpe') || '';
    const p_rpe = (ex.rpe != null && ex.rpe !== '') ? Number(ex.rpe) : null;
    // Per-exercise RPE is no longer asked on the patient screen; keep old values if any
    const rpeFields = actual_rpe ? { ...(p_rpe != null && { p_rpe }), actual_rpe } : {};

    // Aerobic / other — only include if patient logged actual RPE or a distance
    if (!isSetType(ex.type)) {
      const dist = distanceEntry(getActual(ex.instance_id, 'distance'), ex.duration, ex.name);
      if (!actual_rpe && !dist) return null;
      return { name: ex.name, ...rpeFields, ...(dist && { distance: dist }) };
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

  // Per-exercise data for the day: changed sets/reps/weight, actual RPE and the Done checkmark.
  function buildDaySessionData() {
    const sessionData = {};
    dayExercises.forEach(ex => {
      let entry = buildExSessionData(ex);
      if (isDone(ex.instance_id)) entry = { ...(entry || { name: ex.name }), done: true };
      if (entry) sessionData[ex.instance_id] = entry;
    });
    return sessionData;
  }

  // What the summary after Finish workout shows: only what was done and sent
  const [summary, setSummary] = useState(null);
  function summaryOf(body, { fatigue, pain }) {
    const rpes = Object.values(body.session_rpe || {}).map(Number).filter(n => !Number.isNaN(n));
    const dists = Object.values(body.session_data || {}).map(e => e?.distance).filter(Boolean);
    const km = round2(dists.reduce((sum, d) => sum + (Number(d.km) || 0), 0));
    const min = dists.reduce((sum, d) => sum + (Number(d.min) || 0), 0);
    const records = [...new Set(dists.flatMap(d => d.best || []))];
    const isToday = isSameDay(selectedDate, today());
    return {
      dayLabel: isToday ? 'Today' : fmtDate(selectedDate),
      minutes: isToday ? Math.round(timerMsOn() / 60000) : 0,
      done: doneCount,
      total: totalExercises,
      km,
      kmh: km > 0 && min > 0 ? speedKmh(km, min) : null,
      effort: rpes.length ? Math.round(rpes.reduce((a, b) => a + b, 0) / rpes.length) : null,
      pain, fatigue, records,
    };
  }

  // One send for the whole day: effort, how the patient feels, note, checkmarks and set changes.
  async function finishDay({ fatigue, pain, wellbeing, notes }) {
    setSavingReport(true);
    setSendError('');
    try {
      const body = { day_key: dayKey, fatigue, pain, wellbeing, notes };

      if (finishMode === 'workout') {
        const dayTypes = Object.keys(groups);
        body.session_rpe = Object.fromEntries(
          Object.entries(sessionRpe)
            .filter(([key, value]) => {
              if (!key.startsWith(`${dayDateStr}_`)) return false;
              const type = key.replace(`${dayDateStr}_`, '');
              return dayTypes.includes(type) && value !== '' && value != null;
            })
        );
        body.session_data = buildDaySessionData();
      }

      let queued = false;
      try {
        await api.post(`/reports/${patient.id}`, body);
      } catch (e) {
        // No internet: keep it on this phone; it is sent by itself when the connection is back
        if (!isNetworkError(e)) throw e;
        queueReport(patient.id, body);
        queued = true;
      }

      if (body.session_data) {
        const nextSession = { ...sessionPrev };
        Object.values(body.session_data).forEach(ex => {
          if (!ex.set_data && (ex.sets || ex.reps || ex.weight)) {
            nextSession[ex.name] = { sets: ex.sets, reps: ex.reps, weight: ex.weight, date: dayDateStr };
          }
        });
        setSessionPrev(nextSession);
      }
      setActualDirty(false);
      setSentByDay(prev => ({ ...prev, [dayKey]: { fatigue, pain, wellbeing, notes } }));
      if (finishMode === 'workout') setSummary({ ...summaryOf(body, { fatigue, pain }), queued });
      track(queued ? 'finish_queued' : 'finish_sent', finishMode === 'workout' ? 'workout' : 'checkin');
      setFinishMode(null);
    } catch (e) {
      track('finish_failed');
      setSendError('Could not send. Please check your internet and try again.');
    } finally {
      setSavingReport(false);
    }
  }

  const dayReport  = reports.find(r => r.day_key === dayKey);
  const dayUnwell = dayKey in unwellByDay ? unwellByDay[dayKey] : !!dayReport?.unwell;

  // One tap: the therapist hears about it, and the day is not counted as missed
  async function markUnwell(value) {
    setUnwellSaving(true);
    setUnwellError('');
    try {
      await api.post(`/reports/${patient.id}`, { day_key: dayKey, unwell: value });
      setUnwellByDay(prev => ({ ...prev, [dayKey]: value }));
      track(value ? 'unwell_sent' : 'unwell_undo');
    } catch (e) {
      setUnwellError('Could not send. Please check your internet and try again.');
    } finally {
      setUnwellSaving(false);
    }
  }

  // This week: a workout is a day that has a plan (see utils/weekCount.js)
  const weekStat = weekWorkouts({ weekDays, exercises, reports, sentByDay, done });
  const weekPlanned = { length: weekStat.planned };
  const weekDone = weekStat.done;
  const isFutureDay = selectedDate > today();
  const dayWaiting = isWaiting(patient.id, dayKey);
  const sentLine = dayWaiting
    ? <><Icon name="wifiOff" size={17} style={{ color: 'var(--gray-500)', marginRight: 6 }} />Saved on your phone. It will send when you are online</>
    : <><Icon name="check" size={17} style={{ color: 'var(--c-lime-text)', marginRight: 6 }} />Sent to your therapist</>;
  const daySent = !!sentByDay[dayKey] || !!(dayReport && (dayReport.fatigue != null || dayReport.pain != null || dayReport.wellbeing != null || dayReport.notes || Object.keys(dayReport.session_rpe || {}).length > 0 || Object.keys(dayReport.session_data || {}).length > 0));
  const dayInitial = sentByDay[dayKey] || (dayReport ? {
    fatigue: dayReport.fatigue ?? undefined,
    pain: dayReport.pain ?? undefined,
    wellbeing: dayReport.wellbeing ?? undefined,
    notes: dayReport.notes || '',
  } : {});

  // Therapist's target effort for each type of exercise on this day
  const plannedByType = {};
  Object.keys(groups).forEach(type => {
    const t = targetForType(plannedRpe, plannedTypes, type);
    if (t != null) plannedByType[type] = t;
  });

  const totalExercises = dayExercises.length;
  const doneCount = dayExercises.filter(ex => isDone(ex.instance_id)).length;
  const pct = totalExercises > 0 ? Math.round((doneCount / totalExercises) * 100) : 0;

  // Celebrate once, only when the last exercise of the day is ticked here (not when the screen opens)
  const [celebrate, setCelebrate] = useState(false);
  const prevPct = useRef({ key: null, pct: 0 });
  useEffect(() => {
    const prev = prevPct.current;
    if (tickedByHand.current && prev.key === dayDateStr && prev.pct < 100 && pct === 100 && totalExercises > 0) setCelebrate(true);
    tickedByHand.current = false;
    prevPct.current = { key: dayDateStr, pct };
  }, [pct, dayDateStr, totalExercises]);

  function hasAny(date) { return exercises.some(e => e.day_key === dateToKey(date)); }
  // "Not feeling well" on a day: only a small word under the date, for the patient to remember
  function isUnwell(k) {
    if (k in unwellByDay) return !!unwellByDay[k];
    return !!reports.find(r => Number(r.day_key) === k)?.unwell;
  }

  // Same-calendar-week Sunday (used to gate suggestions to current week only)
  const thisWeekSunTime = weekSunday(new Date(dayDateStr)).getTime();

  // Suggest only when: same calendar week as the previous entry, different day, no values entered yet today
  // Progressive exercises are excluded — they have per-set plans that don't map to simple suggestions
  const suggestions = dayExercises.filter(ex => {
    if (!isSetType(ex.type)) return false;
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

  // Fill today's sets/reps/weight from the last session. They are sent with "Finish workout".
  function applySuggestions() {
    const next = { ...actualData };
    suggestions.forEach(ex => {
      const prev = getPrev(ex.name);
      next[`${dayDateStr}_${ex.instance_id}`] = { sets: prev.sets || '', reps: prev.reps || '', weight: prev.weight || '' };
    });
    setActualData(next);
    saveActual(next);
    setDismissed(prev => new Set([...prev, ...suggestions.map(e => e.instance_id)]));
    setActualDirty(true);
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
      {celebrate && <DayComplete onClose={() => setCelebrate(false)} />}
      {/* Week nav */}
      <div className="pweek-nav">
        <button className="icon-btn nav-arrow" aria-label="Previous week" onClick={() => setWeekOffset(o => o - 1)}>‹</button>
        <div ref={dayStripRef} className="pday-strip">
          {weekDays.map(d => {
            const k = dateToKey(d);
            const isToday = isSameDay(d, today());
            const isSelected = isSameDay(d, selectedDate);
            const hasPlan = hasAny(d);
            return (
              <button key={k} className={`pday-tab${isSelected ? ' active' : ''}${isToday ? ' is-today' : ''}`} onClick={() => { track('day_pick'); setSelectedDate(d); }}
                aria-label={`${DAYS[d.getDay()]} ${d.getDate()}${isToday ? ', today' : ''}`}
              >
                <span className="pday-name">{DAYS[d.getDay()].slice(0, 3)}</span>
                <span className="pday-num">{d.getDate()}</span>
                {hasPlan && !isSelected && <span className="rdot" />}
                {isUnwell(k) && <span className="pday-unwell">unwell</span>}
              </button>
            );
          })}
        </div>
        <button className="icon-btn nav-arrow" aria-label="Next week" onClick={() => setWeekOffset(o => o + 1)}>›</button>
      </div>

      {/* Day summary: which day, progress once, and the therapist's target effort */}
      <div className="today-head">
          <div>
            {isSameDay(selectedDate, today()) && <div className="sf-kicker">{fmtDate(selectedDate)}</div>}
            <div className="sf-title">{isSameDay(selectedDate, today()) ? 'Today' : fmtDate(selectedDate)}</div>
          </div>
          {totalExercises > 0 && (
            <div className={`today-count${pct === 100 ? ' all' : ''}`}>
              {pct === 100 ? 'All done' : `${doneCount} of ${totalExercises} done`}
            </div>
          )}
      </div>
      {(totalExercises > 0 || weekPlanned.length > 0 || Object.keys(plannedByType).length > 0) && (
      <div className="p-hero today-summary">
        {(totalExercises > 0 || weekPlanned.length > 0) && (
          <div className="sf-rings">
            {Object.entries(groups).map(([type, list]) => {
              const done = list.filter(ex => isDone(ex.instance_id)).length;
              const meta = TYPE_META[type] || {};
              const name = meta.label || type;
              return (
                <div key={type} className="sf-ring">
                  <Ring value={done} total={list.length} color={meta.ring || meta.color || 'var(--lime)'}
                    label={`${name}: ${done} of ${list.length} done`}>
                    {done}/{list.length}
                  </Ring>
                  <span className="sf-ring-label" style={{ color: meta.color }}>{name}</span>
                </div>
              );
            })}
            {weekPlanned.length > 0 && (
              <div className="sf-ring">
                <Ring value={weekDone} total={weekPlanned.length} color="var(--c-violet)"
                  label={`${weekOffset === currentWeekOffset() ? 'This week' : 'Week'}: ${weekDone} of ${weekPlanned.length} workouts done`}>
                  {weekDone}/{weekPlanned.length}
                </Ring>
                <span className="sf-ring-label" style={{ color: 'var(--c-violet-text)' }}>{weekOffset === currentWeekOffset() ? 'This week' : 'Week'}</span>
              </div>
            )}
          </div>
        )}
        {Object.keys(plannedByType).length > 0 && (
          <div className="today-target">
            <span className="today-target-title">Target effort</span>
            {Object.entries(plannedByType).map(([type, rpe]) => (
              <span key={type} className="today-target-item">
                {TYPE_META[type]?.label || type}: <strong>{rpe}</strong> {RPE[rpe]}
              </span>
            ))}
          </div>
        )}
      </div>
      )}

      <DailyReminder />

      {/* ── Exercise plan ─────────────────────────────────────────────────── */}
      {dayExercises.length === 0 ? (
        <div className="empty">
          <div className="empty-icon"><Icon name="sparkle" size={30} /></div>
          <div className="empty-title">Rest day</div>
          <div>No exercises planned for this day.</div>
          {!isFutureDay && (
            <div style={{ marginTop: 16 }}>
              {daySent && <div style={{ color: dayWaiting ? 'var(--gray-500)' : 'var(--c-lime-text)', fontWeight: 600, fontSize: 14, marginBottom: 8 }}>{sentLine}</div>}
              <button className={daySent ? 'btn btn-ghost' : 'btn btn-primary'} onClick={() => { track('finish_open', 'checkin'); setFinishMode('checkin'); }}>
                {daySent ? 'Edit how I feel' : 'How do you feel today?'}
              </button>
            </div>
          )}
        </div>
      ) : (
        Object.entries(groups).map(([type, exs]) => {
          const meta = TYPE_META[type];
          const BODY_ORDER = BODY_AREA_ORDER;

          const sortedExs =
            isSetType(type)
              ? [...exs].sort((a, b) => {
                  const ai = BODY_ORDER.indexOf(a.body_area || '');
                  const bi = BODY_ORDER.indexOf(b.body_area || '');
                  const aIndex = ai === -1 ? 999 : ai;
                  const bIndex = bi === -1 ? 999 : bi;
                  return aIndex - bIndex;
                })
              : exs;
          // Strength exercises given as work time instead of reps get a "Work" column
          const hasWork = isSetType(type) && sortedExs.some(e => parseDuration(e.duration, 'rest'));
          const span = hasWork ? 9 : 8;

          return (
            <div key={type} style={{ marginBottom: 24 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <Icon name={meta.iconName} size={20} style={{ color: meta.ring || meta.color }} />
                <span style={{ fontWeight: 800, fontSize: 20, color: 'var(--gray-900)' }}>{meta.label}</span>
              </div>

              {isSetType(type) ? (
                <>
                  {/* Suggestion banner — previous session values */}
                  {suggestions.length > 0 && (
                    <div style={{ background: 'var(--c-amber-bg)', border: '1px solid var(--c-amber-line)', borderRadius: 10, padding: '12px 14px', marginBottom: 10 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--c-amber-text)', marginBottom: 8 }}>
                        💡 Based on your last session:
                      </div>
                      {suggestions.map(ex => {
                        const prev = getPrev(ex.name);
                        const parts = [prev.sets && `${prev.sets} sets`, prev.reps && `${prev.reps} reps`, prev.weight && prev.weight].filter(Boolean);
                        const dateLabel = new Date(prev.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
                        return (
                          <div key={ex.instance_id} style={{ fontSize: 13, color: 'var(--c-amber-text)', marginBottom: 3 }}>
                            <strong>{ex.name}:</strong> {parts.join(' × ')}
                            <span style={{ fontSize: 12, color: 'var(--c-amber-text)', marginLeft: 6 }}>({dateLabel})</span>
                          </div>
                        );
                      })}
                      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                        <button className="btn" onClick={applySuggestions}
                          style={{ background: 'var(--c-amber)', color: '#000', padding: '6px 16px', fontSize: 13 }}>
                          ✓ Use these
                        </button>
                        <button className="btn" onClick={dismissSuggestions}
                          style={{ background: 'var(--gray-100)', color: 'var(--gray-600)', padding: '6px 16px', fontSize: 13 }}>
                          Keep original
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="res-table-wrap" style={{ overflowX: 'auto' }}>
                    <table className="resistance-table">
                      <thead>
                        <tr>
                          <th></th>
                          <th>Exercise</th>
                          <th>Body</th>
                          <th>Sets</th>
                          <th>Reps</th>
                          <th>Weight</th>
                          {hasWork && <th>Work</th>}
                          <th>Rest</th>
                          <th>Equipment</th>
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
                                  <td colSpan={span + 1}>{bodyAreaLabel(ex.body_area)}</td>
                                </tr>
                              )}

                              <tr className={done_ ? 'done' : ''}>
                                <td style={{ width: 60 }}>
                                  <button className="p-ex-icon-btn" onClick={() => setLightbox(ex)}>
                                    {ex.img_data || ex.img_url ? (
                                      <img crossOrigin={/\/api\/img\//.test(ex.img_data || ex.img_url || '') ? 'anonymous' : undefined} src={ex.img_data || ex.img_url} alt={ex.name}
                                        style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover', objectPosition: ex.img_split ? '0% 50%' : undefined }} />
                                    ) : (
                                      <div className="ex-icon" style={{ background: meta.bg, color: meta.color, width: 44, height: 44 }}>
                                        {ex.image || <Icon name={meta.iconName} size={22} />}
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
                                            background: active ? (liked ? 'var(--c-lime-bg)' : 'var(--c-red-bg)') : 'var(--gray-100)',
                                            border: `1px solid ${active ? (liked ? 'var(--c-lime-line)' : 'var(--c-red-line)') : 'var(--gray-200)'}`,
                                            borderRadius: 6, padding: '2px 7px', cursor: 'pointer', fontSize: 13,
                                          }}
                                          title={liked ? 'Like this exercise' : 'Dislike this exercise'}
                                        ><Icon name={liked ? 'thumbUp' : 'thumbDown'} size={17} /></button>
                                      );
                                    })}
                                  </div>
                                </td>

                                <td>{bodyAreaLabel(ex.body_area) || '-'}</td>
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
                                        {restText}
                                      </button>
                                    );
                                  })()}
                                </td>
                                <td>{ex.equipment || '-'}</td>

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
                                  <td colSpan={span} style={{ fontSize: 13, color: 'var(--gray-500)' }}>{ex.notes}</td>
                                </tr>
                              )}

                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Phones and tablets: one card per exercise instead of the wide table */}
                  <div className="res-cards">
                    {sortedExs.map((ex, index) => {
                      const prev = sortedExs[index - 1];
                      const newBodySection = !prev || prev.body_area !== ex.body_area;
                      const setOvr = ex.set_overrides
                        ? (() => { try { return JSON.parse(ex.set_overrides); } catch { return []; } })()
                        : [];
                      const steps = workSteps(ex, setOvr.length);
                      const workChip = steps.length > 0 && (
                        <button className="timer-chip" title="Start work / rest timer"
                          onClick={() => startWorkFrom(sortedExs, ex)}>
                          ▶ Work {steps[0].sets > 1 ? `${steps[0].sets} × ` : ''}{ex.duration}
                        </button>
                      );
                      const restText = ex.rest || ex.rest_seconds;
                      const restSec = parseDuration(restText, 'rest');
                      const restChip = restSec
                        ? <button className="timer-chip rest" title="Start rest timer"
                            onClick={() => startTimer(ex.name, [{ label: 'Rest between sets', seconds: restSec, say: 'Rest' }])}>
                            Rest {restText}
                          </button>
                        : (restText ? <span>Rest {restText}</span> : null);
                      return (
                        <Fragment key={ex.instance_id}>
                          {newBodySection && ex.body_area && (
                            <div className="str-group">{bodyAreaLabel(ex.body_area)}</div>
                          )}
                          <StrengthCard
                            ex={ex} meta={meta} done={isDone(ex.instance_id)} setOvr={setOvr}
                            actualSetData={actualData[`${dayDateStr}_${ex.instance_id}`]?.set_data || []}
                            workChip={workChip} restChip={restChip}
                            getActual={field => getActual(ex.instance_id, field)}
                            setActual={(field, val) => setActual(ex.instance_id, field, val)}
                            setActualSet={(i, field, val) => setActualSet(ex.instance_id, i, field, val)}
                            addActualSet={() => addActualSet(ex.instance_id)}
                            removeActualSet={i => removeActualSet(ex.instance_id, i)}
                            rating={getExRating(ex.name)}
                            onRate={liked => toggleExRating(ex.name, liked)}
                            onToggleDone={() => toggleDone(ex.instance_id)}
                            onOpenImage={() => setLightbox(ex)}
                          />
                        </Fragment>
                      );
                    })}
                  </div>

                  {/* Changed values are sent together with "Finish workout" */}
                  {actualDirty && (
                    <div style={{ marginTop: 10, background: 'var(--c-cyan-bg)', border: '1px solid var(--c-cyan-line)', borderRadius: 10, padding: '10px 14px', color: 'var(--c-cyan-text)', fontSize: 13 }}>
                      Your changes are saved on this phone and will be sent when you tap <strong>Finish workout</strong>.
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
                    startTimer(ex.name, ivSteps.filter(st => st.row >= rowIdx).map(({ label, seconds, say, row }) => ({ label, seconds, say, rpe: intervals[row]?.rpe })), gpsKeyOf(ex));

                  return (
                    <Fragment key={ex.instance_id}>
                    <AerobicCard
                      ex={ex} meta={meta} done={done_} intervals={intervals}
                      equipLabels={equipLabels} incline={aerEquip?.incline || ''}
                      durSec={durSec} restSec={restSec} ivSteps={ivSteps} ivTotal={ivTotal}
                      onStartAll={() => startIntervalsFrom(0)}
                      onStartFrom={startIntervalsFrom}
                      onStartPlain={() => startTimer(ex.name, [{ label: 'Exercise time', seconds: durSec, say: 'Start' }], gpsKeyOf(ex))}
                      onStartRest={() => startTimer(ex.name, [{ label: 'Rest', seconds: restSec, say: 'Rest' }])}
                      rating={getExRating(ex.name)}
                      onRate={liked => toggleExRating(ex.name, liked)}
                      onToggleDone={() => toggleDone(ex.instance_id)}
                      onOpenImage={() => setLightbox(ex)}
                      distance={getActual(ex.instance_id, 'distance') || null}
                      onDistance={d => setActual(ex.instance_id, 'distance', d)}
                      gpsKey={gpsKeyOf(ex)}
                      best={bestsFor(reports, ex.name, dayKey)}
                    />
                    <div className={`pt-card aer-desktop${done_ ? ' done' : ''}`}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 16px' }}>
                        <button className="p-ex-icon-btn" onClick={() => setLightbox(ex)}>
                          {ex.img_data || ex.img_url ? (
                            <img crossOrigin={/\/api\/img\//.test(ex.img_data || ex.img_url || '') ? 'anonymous' : undefined} src={ex.img_data || ex.img_url} alt={ex.name}
                              style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover', objectPosition: ex.img_split ? '0% 50%' : undefined }} />
                          ) : (
                            <div className="ex-icon" style={{ background: meta.bg, color: meta.color, width: 44, height: 44 }}>
                              {ex.image || <Icon name={meta.iconName} size={22} />}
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
                              : <span style={{ fontSize: 13, color: 'var(--gray-900)' }}><span style={{ color: 'var(--gray-500)' }}>Time</span> {ex.duration}</span>)}
                            {restSec > 0 && (
                              <button className="timer-chip rest" title="Start rest timer"
                                onClick={() => startTimer(ex.name, [{ label: 'Rest', seconds: restSec, say: 'Rest' }])}>
                                Rest {ex.rest}
                              </button>
                            )}
                            {ex.distance  && <span style={{ fontSize: 13, color: 'var(--gray-900)' }}><span style={{ color: 'var(--gray-500)' }}>Distance</span> {ex.distance}</span>}
                            {ex.speed     && <span style={{ fontSize: 13, color: 'var(--gray-900)' }}><span style={{ color: 'var(--gray-500)' }}>Speed</span> {ex.speed}</span>}
                            {ex.equipment && <span dir="auto" style={{ fontSize: 13, color: 'var(--gray-900)' }}><span style={{ color: 'var(--gray-500)' }}>Equipment</span> {ex.equipment}</span>}
                            {equipLabels.map(label => (
                              <span key={label} style={{
                                fontSize: 12, background: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)',
                                border: '1px solid var(--c-cyan-line)', borderRadius: 8,
                                padding: '1px 7px', fontWeight: 500, whiteSpace: 'nowrap',
                              }}>{label}</span>
                            ))}
                            {aerEquip?.incline && (
                              <span style={{
                                fontSize: 12, background: 'var(--c-amber-bg)', color: 'var(--c-amber-text)',
                                border: '1px solid var(--c-amber-line)', borderRadius: 8,
                                padding: '1px 7px', fontWeight: 600, whiteSpace: 'nowrap',
                              }}>Incline {aerEquip.incline}</span>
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
                                    background: active ? (liked ? 'var(--c-lime-bg)' : 'var(--c-red-bg)') : 'var(--gray-100)',
                                    border: `1px solid ${active ? (liked ? 'var(--c-lime-line)' : 'var(--c-red-line)') : 'var(--gray-200)'}`,
                                    borderRadius: 6, padding: '2px 6px', cursor: 'pointer', fontSize: 12,
                                  }}
                                  title={liked ? 'Like this exercise' : 'Dislike this exercise'}
                                ><Icon name={liked ? 'thumbUp' : 'thumbDown'} size={17} /></button>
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

                      {ex.notes && (
                        <div style={{ padding: '0 16px 12px', fontSize: 13, color: 'var(--gray-500)' }}>{ex.notes}</div>
                      )}

                      {ex.link && (
                        <div style={{ padding: '0 16px 12px' }}>
                          <a href={ex.link} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: 'var(--blue)' }}>
                            🔗 Reference
                          </a>
                        </div>
                      )}
                    </div>
                    </Fragment>
                  );
                })
              )}
            </div>
          );
        })
      )}

      {/* ── Finish workout: one place to send everything ───────────────── */}
      {dayExercises.length > 0 && (
        <div style={{ marginTop: 20 }}>
          {isFutureDay ? (
            <div style={{ fontSize: 13, color: 'var(--gray-400)', textAlign: 'center' }}>
              You can finish this workout on the day.
            </div>
          ) : daySent ? (
            <div style={{ background: 'var(--card)', borderRadius: 18, padding: '16px', color: 'var(--gray-900)', textAlign: 'center' }}>
              <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>{sentLine}</div>
              <div style={{ fontSize: 13, marginBottom: 10, color: 'var(--gray-500)' }}>{doneCount} of {totalExercises} exercises done</div>
              <button className="btn btn-ghost" style={{ fontSize: 13 }} onClick={() => { track('finish_open', 'workout'); setFinishMode('workout'); }}>
                Edit and send again
              </button>
            </div>
          ) : (
            <button className="btn btn-primary" style={{ width: '100%', padding: 14, fontSize: 16 }}
              onClick={() => { track('finish_open', 'workout'); setFinishMode('workout'); }}>
              🏁 Finish workout
            </button>
          )}
        </div>
      )}

      {/* ── Not feeling well today ───────────────────────────────────────── */}
      {dayExercises.length > 0 && !isFutureDay && (dayUnwell ? (
        <div className="unwell-card" role="status">
          <div className="unwell-title"><Icon name="check" size={17} /> Rest today</div>
          <div className="unwell-text">Your therapist knows you are not feeling well. This day will not count as missed.</div>
          <button className="btn btn-ghost" disabled={unwellSaving} onClick={() => markUnwell(false)}>Undo</button>
          {unwellError && <div className="unwell-error">{unwellError}</div>}
        </div>
      ) : (
        <div className="unwell-ask">
          <button className="unwell-btn" disabled={unwellSaving} onClick={() => markUnwell(true)}>
            {unwellSaving ? 'Sending…' : 'Not feeling well today?'}
          </button>
          {unwellError && <div className="unwell-error">{unwellError}</div>}
        </div>
      ))}

      {finishMode && (
        <FinishWorkout
          mode={finishMode}
          dayLabel={isSameDay(selectedDate, today()) ? 'Today' : fmtDate(selectedDate)}
          types={Object.keys(groups)}
          doneCount={doneCount}
          total={totalExercises}
          getTypeRpe={getTypeRpe}
          setTypeRpe={setTypeRpe}
          planRating={getPlanRating()}
          plannedByType={plannedByType}
          onPlanRating={togglePlanRating}
          initial={dayInitial}
          saving={savingReport}
          error={sendError}
          onSend={finishDay}
          onClose={() => { track('finish_close'); setFinishMode(null); setSendError(''); }}
        />
      )}

      {summary && (
        <WorkoutSummary data={summary} weekDone={weekDone} weekPlanned={weekPlanned.length}
          onClose={() => { track('summary_close'); setSummary(null); }} />
      )}

      {lightbox && <Lightbox exercise={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
}
