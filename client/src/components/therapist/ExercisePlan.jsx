import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../../utils/api';
import { DAYS, TYPE_META, RPE } from '../../constants';
import { targetForType, targetTypesForDay } from '../../utils/rpeTargets';
import { dateToKey, keyToDate, sundayOfWeekOffset, weekLabel, fmtDate, isSameDay, today, uid, localDateStr, currentWeekOffset } from '../../utils/calendar';
import ExerciseCard from './ExerciseCard';
import ExerciseForm from './ExerciseForm';
import CopyModal from './CopyModal';
import CopySelectedModal from './CopySelectedModal';
import CrossPatientCopyModal from './CrossPatientCopyModal';
import MonthView from '../patient/MonthView';
import { ConfirmModal } from '../shared/Modal';
import NotifyPlanButton from './NotifyPlanButton';
import MedicalCalendar from './MedicalCalendar';
import { runWithRetry } from '../../utils/saveGuard';
import GlobalRulesPanel, {
  loadAutoFilled, saveAutoFilled,
  loadOverridden, saveOverridden,
} from './GlobalRulesPanel';
import Icon from '../shared/Icon';
import { syncRulesFromServer } from '../../utils/rulesSync';
import Loading from '../shared/Loading';

// Compute the list of patient modifications for one exercise vs its session_data entry.
// Returns [] when nothing changed.
function computeDiffs(ex, entry) {
  if (!entry) return [];
  const diffs = [];

  if (ex.type === 'resistance') {
    const setOvr = (() => { try { return ex.set_overrides ? JSON.parse(ex.set_overrides) : []; } catch { return []; } })();

    if (setOvr.length > 0 && entry.set_data?.length) {
      entry.set_data.forEach((actual, idx) => {
        if (actual.removed) {
          diffs.push({ type: 'removed', icon: 'minus', label: `Removed set ${idx + 1}`, id: `set-${idx}-rm` });
        } else if (actual.added) {
          const detail = [actual.reps && `${actual.reps} reps`, actual.weight].filter(Boolean).join(' × ');
          diffs.push({ type: 'added', icon: 'plus', label: `Added set ${idx + 1}${detail ? `: ${detail}` : ''}`, id: `set-${idx}-add` });
        } else {
          const planned = setOvr[idx];
          if (planned) {
            const rDiff = actual.reps   && String(actual.reps)   !== String(planned.reps   || '');
            const wDiff = actual.weight && String(actual.weight) !== String(planned.weight || '');
            if (rDiff || wDiff) {
              const from = [planned.reps && `${planned.reps} reps`, planned.weight].filter(Boolean).join(' × ') || '—';
              const to   = [actual.reps  && `${actual.reps} reps`,  actual.weight ].filter(Boolean).join(' × ') || '—';
              diffs.push({ type: 'modified', icon: 'edit', label: `Set ${idx + 1}: ${from} → ${to}`, id: `set-${idx}-mod` });
            }
          }
        }
      });
    } else {
      [['sets', ex.sets, 'Sets'], ['reps', ex.reps, 'Reps'], ['weight', ex.weight, 'Weight']].forEach(([key, planned, label]) => {
        const actual = entry[key];
        if (actual && String(actual) !== String(planned || '')) {
          diffs.push({ type: 'modified', icon: 'edit', label: `${label}: ${planned || '—'} → ${actual}`, id: `field-${key}` });
        }
      });
    }
  }

  if (entry.actual_rpe) {
    const planned = ex.rpe;
    diffs.push({
      type: 'rpe', icon: 'progress',
      label: planned && String(entry.actual_rpe) !== String(planned)
        ? `RPE: target ${planned} → actual ${entry.actual_rpe}`
        : `RPE logged: ${entry.actual_rpe}`,
      id: 'rpe',
    });
  }

  return diffs;
}

// Describes a reminder's timing in plain English.
// Uses the fields now guaranteed to exist in reminder objects.
function triggerDesc(r) {
  if (r.trigger_type === 'on')          return 'on treatment day';
  if (r.trigger_type === 'during_week') return 'during treatment week';
  const dir  = r.trigger_type === 'before' ? 'before' : 'after';
  const unit = Number(r.offset_value) === 1
    ? String(r.offset_unit).replace(/s$/, '')
    : r.offset_unit;
  return `${r.offset_value} ${unit} ${dir} treatment`;
}

export default function ExercisePlan({ patient }) {
  const [weekOffset, setWeekOffset]   = useState(() => currentWeekOffset());
  const [selectedDay, setSelectedDay] = useState(today());
  const [exercises, setExercises]     = useState([]);
  const [showAdd, setShowAdd]         = useState(false);
  const [calView, setCalView]         = useState('week'); // 'week' | 'month'
  const [showCalendar, setShowCalendar] = useState(false);  // Medical calendar window
  const [calRefresh, setCalRefresh]     = useState(0);      // bumps after the window closes
  const [loading, setLoading]         = useState(false);

  // Reminder banners (top of week view, dismissable)
  const [reminders, setReminders]           = useState([]);
  const [dismissedLocal, setDismissedLocal] = useState(new Set());

  // Week-view calendar markers — two separate structures
  const [treatmentDates, setTreatmentDates] = useState({});
  const [reminderDates,  setReminderDates]  = useState({});
  const [pausedDates,    setPausedDates]    = useState({});

  // Hover tooltips for the day-strip badges
  const [treatmentTooltip, setTreatmentTooltip] = useState(null);
  const [reminderTooltip,  setReminderTooltip]  = useState(null);

  // Clinical events (separate feature)
  const [eventWeekData, setEventWeekData]   = useState({ reminders: [], markers: {} });
  const [eventDismissed, setEventDismissed] = useState(new Set());
  const [eventTooltip,   setEventTooltip]   = useState(null);

  // Month-view calendar markers
  const [monthYear, setMonthYear]                     = useState({ year: new Date().getFullYear(), month: new Date().getMonth() });
  const [monthTreatmentDates, setMonthTreatmentDates] = useState({});
  const [monthReminderDates,  setMonthReminderDates]  = useState({});
  const [monthPausedDates,    setMonthPausedDates]    = useState({});

  // Therapist-defined planned session RPE for the selected day
  const [plannedRpe, setPlannedRpe] = useState(null);        // older single target for the whole day
  const [plannedTypes, setPlannedTypes] = useState({});      // { resistance: 7, aerobic: 4 }
  const [plannedRpeSaving, setPlannedRpeSaving] = useState(false);

  // ── Ratings (patient like/dislike per exercise and per plan day) ─────────
  const [ratings,     setRatings]     = useState({ exercises: {}, plans: {} });
  const [ratingAlert, setRatingAlert] = useState(null); // { name, liked, onConfirm }

  useEffect(() => {
    if (!patient) return;
    api.get(`/ratings/${patient.id}`)
      .then(r => setRatings(r.data || { exercises: {}, plans: {} }))
      .catch(() => setRatings({ exercises: {}, plans: {} }));
  }, [patient]); // eslint-disable-line react-hooks/exhaustive-deps

  function getExRating(name) {
    return ratings.exercises[(name || '').trim().toLowerCase()] || null;
  }

  // ── Global Rules ──────────────────────────────────────────────────────────
  const [showGlobalRules, setShowGlobalRules] = useState(false);
  const [autoFilledIds,   setAutoFilledIds]   = useState(new Set());
  const [overriddenIds,   setOverriddenIds]   = useState(new Set());

  // Load auto-filled / overridden IDs whenever the patient changes:
  // first this browser's copy, then the server copy once it arrives.
  useEffect(() => {
    if (!patient) return;
    let alive = true;
    setAutoFilledIds(loadAutoFilled(patient.id));
    setOverriddenIds(loadOverridden(patient.id));
    syncRulesFromServer(patient.id).then(() => {
      if (!alive) return;
      setAutoFilledIds(loadAutoFilled(patient.id));
      setOverriddenIds(loadOverridden(patient.id));
    });
    return () => { alive = false; };
  }, [patient]);

  async function handleApplyRules(preview) {
    // preview: [{ex, fields, updates}]
    // One save for all of them: either every exercise gets the rule, or none does
    const ok = await runWithRetry(() => api.put(`/exercises/${patient.id}/bulk`, {
      exercises: preview.map(({ ex, updates }) => ({ ...ex, ...updates })),
    }), 'apply the rule');
    if (!ok) { load(); return; }
    const newIds = new Set([...autoFilledIds, ...preview.map(({ ex }) => ex.instance_id)]);
    setAutoFilledIds(newIds);
    saveAutoFilled(patient.id, newIds);
    load();
  }

  function markOverridden(instanceId) {
    if (!autoFilledIds.has(instanceId)) return; // only track if it was auto-filled
    if (overriddenIds.has(instanceId)) return;
    const next = new Set([...overriddenIds, instanceId]);
    setOverriddenIds(next);
    saveOverridden(patient.id, next);
  }

  // ── Reports (for patient-modified badge and change diffs) ─────────────────
  const [reports, setReports] = useState([]);
  useEffect(() => {
    if (!patient) return;
    api.get(`/reports/${patient.id}`).then(r => setReports(r.data || [])).catch(() => setReports([]));
  }, [patient]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Exercise load ──────────────────────────────────────────────────────────
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(() => {
    if (!patient) return;
    setLoading(true);
    api.get(`/exercises/${patient.id}`)
      .then(r => { setExercises(r.data); setLoadError(false); })
      .catch(err => { console.error(err); setLoadError(true); })
      .finally(() => setLoading(false));
  }, [patient]);

  useEffect(() => { load(); }, [load]);

  const dayKey      = dateToKey(selectedDay);
  const dayExercises = exercises.filter(e => e.day_key === dayKey);

  // Instance IDs the patient has submitted exercise data for on the selected day
  const patientModifiedIds = useMemo(() => {
    const report = reports.find(r => r.day_key === dayKey);
    if (!report?.session_data) return new Set();
    // An entry that only says "done" is not a change to the exercise
    return new Set(Object.entries(report.session_data)
      .filter(([, d]) => Object.keys(d || {}).some(k => k !== 'name' && k !== 'done'))
      .map(([id]) => id));
  }, [reports, dayKey]);

  // Exercises the patient checked as done on the selected day
  const patientDoneIds = useMemo(() => {
    const report = reports.find(r => r.day_key === dayKey);
    if (!report?.session_data) return new Set();
    return new Set(Object.entries(report.session_data).filter(([, d]) => d?.done).map(([id]) => id));
  }, [reports, dayKey]);

  // ── Patient change diffs (depend on dayExercises, so must follow it) ───────
  const dayReport    = useMemo(() => reports.find(r => r.day_key === dayKey), [reports, dayKey]);
  const sessionData  = useMemo(() => dayReport?.session_data  || {}, [dayReport]);
  const ackedChanges = useMemo(() => dayReport?.acked_changes || {}, [dayReport]);

  const exerciseDiffs = useMemo(() => {
    const map = {};
    dayExercises.forEach(ex => {
      const entry = sessionData[ex.instance_id];
      if (entry) map[ex.instance_id] = computeDiffs(ex, entry);
    });
    return map;
  }, [dayExercises, sessionData]); // eslint-disable-line react-hooks/exhaustive-deps

  const dayChanges = useMemo(() =>
    dayExercises
      .map(ex => ({ ex, diffs: exerciseDiffs[ex.instance_id] || [] }))
      .filter(({ diffs }) => diffs.length > 0),
    [dayExercises, exerciseDiffs]
  );
  const unackedCount = dayChanges.filter(({ ex }) => !ackedChanges[ex.instance_id]).length;

  // "Apply to plan": the patient's numbers go to the same exercise on every later day in the plan.
  const [applied, setApplied] = useState({});   // instance_id -> { busy } or { n } or { error }
  async function applyChange(instanceId) {
    setApplied(a => ({ ...a, [instanceId]: { busy: true } }));
    try {
      const r = await api.post(`/exercises/${patient.id}/${instanceId}/apply-patient`, { day_key: dayKey });
      setReports(prev => prev.map(rep =>
        rep.day_key === dayKey ? { ...rep, acked_changes: r.data.acked_changes } : rep
      ));
      setApplied(a => ({ ...a, [instanceId]: { n: r.data.updated } }));
      load();
    } catch (err) {
      setApplied(a => ({ ...a, [instanceId]: { error: err?.response?.data?.error || 'Could not apply. Try again.' } }));
    }
  }

  async function ackChange(instanceId) {
    const next = { ...ackedChanges, [instanceId]: new Date().toISOString() };
    setReports(prev => prev.map(r =>
      r.day_key === dayKey ? { ...r, acked_changes: next } : r
    ));
    api.post(`/reports/${patient.id}/ack`, { day_key: dayKey, instance_id: instanceId }).catch(console.error);
  }

  function ackAllChanges() {
    const now = new Date().toISOString();
    const next = { ...ackedChanges };
    dayChanges.forEach(({ ex }) => { next[ex.instance_id] = now; });
    setReports(prev => prev.map(r =>
      r.day_key === dayKey ? { ...r, acked_changes: next } : r
    ));
    dayChanges.forEach(({ ex }) => {
      api.post(`/reports/${patient.id}/ack`, { day_key: dayKey, instance_id: ex.instance_id }).catch(console.error);
    });
  }

  const weekStart = sundayOfWeekOffset(weekOffset);
  const weekDays  = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });

  // ── Planned RPE load (per selected day) ────────────────────────────────────
  useEffect(() => {
    if (!patient) return;
    api.get(`/exercises/${patient.id}/day-plan/${dayKey}`)
      .then(r => { setPlannedRpe(r.data.planned_rpe ?? null); setPlannedTypes(r.data.planned_rpe_types || {}); })
      .catch(() => { setPlannedRpe(null); setPlannedTypes({}); });
  }, [patient, dayKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save the target for one type. The first time, an older whole-day target is copied to every type.
  async function savePlannedRpe(type, val) {
    const rpe = (val === '' || val == null) ? null : Number(val);
    const next = {};
    targetTypesForDay(dayExercises).forEach(t => {
      const cur = targetForType(plannedRpe, plannedTypes, t);
      if (cur != null) next[t] = cur;
    });
    if (rpe == null) delete next[type]; else next[type] = rpe;
    setPlannedTypes(next);
    setPlannedRpe(null);
    setPlannedRpeSaving(true);
    await api.put(`/exercises/${patient.id}/day-plan/${dayKey}`, { planned_rpe_types: next })
      .catch(console.error)
      .finally(() => setPlannedRpeSaving(false));
  }

  // ── Week-view data load ────────────────────────────────────────────────────
  useEffect(() => {
    if (!patient) return;
    const ws = localDateStr(weekDays[0]);
    const we = localDateStr(weekDays[6]);

    // Dismissable reminder banners
    api.get(`/treatments/${patient.id}/reminders?week_start=${ws}&week_end=${we}`)
      .then(r => setReminders(r.data))
      .catch(() => setReminders([]));

    // Calendar markers — response is { treatmentDates, reminderDates, pausedDates, pausePeriods }
    api.get(`/treatments/${patient.id}/cycles?week_start=${ws}&week_end=${we}`)
      .then(r => {
        setTreatmentDates(r.data.treatmentDates || {});
        setReminderDates(r.data.reminderDates   || {});
        setPausedDates(r.data.pausedDates       || {});
      })
      .catch(() => { setTreatmentDates({}); setReminderDates({}); setPausedDates({}); });

    // Clinical events
    api.get(`/events/${patient.id}/week?week_start=${ws}&week_end=${we}`)
      .then(r => setEventWeekData(r.data))
      .catch(() => setEventWeekData({ reminders: [], markers: {} }));

    setEventDismissed(new Set());
  }, [patient, weekOffset, calRefresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Month-view data load ───────────────────────────────────────────────────
  useEffect(() => {
    if (calView !== 'month' || !patient) return;
    const firstDay = new Date(monthYear.year, monthYear.month, 1);
    const lastDay  = new Date(monthYear.year, monthYear.month + 1, 0);
    const ws = localDateStr(firstDay);
    const we = localDateStr(lastDay);
    api.get(`/treatments/${patient.id}/cycles?week_start=${ws}&week_end=${we}`)
      .then(r => {
        setMonthTreatmentDates(r.data.treatmentDates || {});
        setMonthReminderDates(r.data.reminderDates   || {});
        setMonthPausedDates(r.data.pausedDates       || {});
      })
      .catch(() => { setMonthTreatmentDates({}); setMonthReminderDates({}); setMonthPausedDates({}); });
  }, [patient, calView, monthYear.year, monthYear.month, calRefresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Clinical event helpers ─────────────────────────────────────────────────
  async function dismissEvent(reminder) {
    const key = `${reminder.event_id}|${reminder.occurrence_date}|${reminder.reminder_kind}`;
    setEventDismissed(prev => new Set([...prev, key]));
    await api.post(`/events/${patient.id}/dismiss`, {
      event_id:        reminder.event_id,
      occurrence_date: reminder.occurrence_date,
      reminder_kind:   reminder.reminder_kind,
    }).catch(console.error);
  }

  const PRIORITY_COLORS = { info: 'var(--c-cyan)', caution: 'var(--c-amber)', important: 'var(--c-red)' };
  const PRIORITY_BG     = { info: 'var(--c-cyan-bg)', caution: 'var(--c-amber-bg)', important: 'var(--c-red-bg)' };
  const PRIORITY_BORDER = { info: 'var(--c-cyan-line)', caution: 'var(--c-amber-line)', important: 'var(--c-red-line)' };
  const CATEGORY_ICONS  = { scan: 'scan', doctor: 'stethoscope', treatment: 'syringe', test: 'flask', follow_up: 'plan', other: 'calendar' };

  function eventReminderLabel(r) {
    if (r.reminder_kind === 'event_day' || r.reminder_kind === 'same_day') return r.title;
    const dir = r.reminder_kind === 'before' ? 'before' : 'after';
    return `${r.offset_value} ${r.offset_unit} ${dir} — ${r.title}`;
  }

  const visibleEventReminders = eventWeekData.reminders.filter(
    r => !eventDismissed.has(`${r.event_id}|${r.occurrence_date}|${r.reminder_kind}`)
  );

  // ── Treatment reminder banner helpers ──────────────────────────────────────
  async function dismissReminder(reminder) {
    setDismissedLocal(prev => new Set([...prev, `${reminder.rule_id}|${reminder.occurrence_date}`]));
    await api.post(`/treatments/${patient.id}/dismiss`, {
      rule_id:         reminder.rule_id,
      occurrence_date: reminder.occurrence_date,
    }).catch(console.error);
  }

  const visibleReminders = reminders.filter(
    r => !dismissedLocal.has(`${r.rule_id}|${r.occurrence_date}`)
  );
  const todayStr = localDateStr(today());

  // ── Exercise helpers ───────────────────────────────────────────────────────
  function hasExercise(date) {
    return exercises.some(e => e.day_key === dateToKey(date));
  }

  // Same instance_id on every try, so a retry or a double tap never adds the exercise twice.
  async function addExercise(form) {
    const body = { ...form, day_key: dayKey, instance_id: uid() };
    const ok = await runWithRetry(() => api.post(`/exercises/${patient.id}`, body), 'add the exercise');
    if (ok) { load(); setShowAdd(false); }
    return ok;
  }

  // Intercept add — show rating alert if patient previously rated this exercise
  function handleAddExercise(form) {
    const rating = getExRating(form.name);
    if (rating) {
      setShowAdd(false);
      setRatingAlert({
        name: form.name,
        liked: rating === 'liked',
        onConfirm: async () => {
          const body = { ...form, day_key: dayKey, instance_id: uid() };
          const ok = await runWithRetry(() => api.post(`/exercises/${patient.id}`, body), 'add the exercise');
          if (ok) load();
          setRatingAlert(null);
        },
      });
      return true;
    }
    return addExercise(form);
  }

  // Intercept single-exercise copy — show rating alert if needed
  function handleCopyExercise(ex) {
    const rating = getExRating(ex.name);
    const openModal = () => setCopyModal({ mode: 'exercise', sourceLabel: ex.name, srcDayKey: dayKey, instanceId: ex.instance_id });
    if (rating) {
      setRatingAlert({
        name: ex.name,
        liked: rating === 'liked',
        onConfirm: () => { openModal(); setRatingAlert(null); },
      });
    } else {
      openModal();
    }
  }

  async function editExercise(ex, updated) {
    const ok = await runWithRetry(() => api.put(`/exercises/${patient.id}/${ex.instance_id}`, updated), 'save the changes');
    if (!ok) return false;
    markOverridden(ex.instance_id);
    load();
    return true;
  }

  async function deleteExercise(ex) {
    const ok = await runWithRetry(() => api.delete(`/exercises/${patient.id}/${ex.instance_id}`), 'delete the exercise');
    if (ok) load();
    return ok;
  }

  // ── Bulk-delete selection ──────────────────────────────────────────────────
  const [selectMode,        setSelectMode]        = useState(false);
  const [selectedIds,       setSelectedIds]       = useState(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [copySelectedOpen,  setCopySelectedOpen]  = useState(false);

  async function copySelectedExercises({ dst_pid, dst_day_key, mode }) {
    await api.post(`/exercises/${patient.id}/copy-selected`, {
      instance_ids: [...selectedIds], dst_pid, dst_day_key, mode,
    });
    if (dst_pid === patient.id) load();
    exitSelectMode();
  }

  // Clear selection whenever the viewed day changes
  useEffect(() => {
    setSelectMode(false);
    setSelectedIds(new Set());
  }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleSelect(instanceId) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(instanceId)) next.delete(instanceId); else next.add(instanceId);
      return next;
    });
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  async function bulkDeleteExercises() {
    const ok = await runWithRetry(
      () => api.delete(`/exercises/${patient.id}/bulk`, { data: { instance_ids: [...selectedIds] } }),
      'delete the exercises');
    setConfirmBulkDelete(false);
    if (!ok) return;
    load();
    exitSelectMode();
  }

  // ── Within-patient copy ────────────────────────────────────────────────────
  const [showChanges, setShowChanges] = useState(true);
  const [copyModal, setCopyModal] = useState(null);

  async function doCopy(params) {
    const { mode } = copyModal;
    if (mode === 'exercise') {
      await api.post(`/exercises/${patient.id}/copy-exercise`, params);
    } else if (mode === 'day') {
      await api.post(`/exercises/${patient.id}/copy-day`, params);
    } else {
      await api.post(`/exercises/${patient.id}/copy`, params);
    }
    load();
    setCopyModal(null);
  }

  // ── Cross-patient copy ─────────────────────────────────────────────────────
  const [crossModal, setCrossModal] = useState(null);
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  // crossModal shape: { type: 'exercise'|'day'|'week', srcDayKey?, srcWeekOffset?, instanceId?, sourceLabel? }

  async function doXCopy(params) {
    // params: { dst_pid, dst_day_key?, dst_week_offset?, mode: 'append'|'replace' }
    const type = crossModal.type;
    // a failure throws, and the copy window shows it as a red line
    if (type === 'exercise') {
      await api.post(`/exercises/${patient.id}/cross-copy-exercise`, {
        instance_id: crossModal.instanceId,
        dst_pid:     params.dst_pid,
        dst_day_key: params.dst_day_key,
        mode:        params.mode,
      });
    } else if (type === 'day') {
      await api.post(`/exercises/${patient.id}/cross-copy-day`, {
        src_day_key: crossModal.srcDayKey,
        dst_pid:     params.dst_pid,
        dst_day_key: params.dst_day_key,
        mode:        params.mode,
      });
    } else {
      await api.post(`/exercises/${patient.id}/cross-copy-week`, {
        src_week_offset: crossModal.srcWeekOffset,
        dst_pid:         params.dst_pid,
        dst_week_offset: params.dst_week_offset,
        mode:            params.mode,
      });
    }
    setCrossModal(null);
  }

  // ── Exercise alert computation ─────────────────────────────────────────────
  // MUST stay here — before any early return — so React always calls this hook
  // in the same order regardless of whether `patient` is set.
  //
  // Both alerts are evaluated relative to `dayKey` (the selected day):
  //
  //   noProgression: ≥14 days have elapsed since any load/intensity field last
  //                  changed for this exercise.  Uses first occurrence as the
  //                  "change day" when parameters have never changed.
  //
  //   noVariation:   ≥14 days have elapsed since this exercise name was first
  //                  used in its current unbroken streak (a gap of >14 days
  //                  between two occurrences resets the streak).
  //
  // Threshold is ≥14 days for both, consistent with the clinical definition of
  // "two full weeks without a change".
  const exerciseAlerts = useMemo(() => {
    if (!exercises.length) return {};

    // Normalise a single param value: null / undefined / '' all become ''.
    function normParam(v) {
      return (v == null || v === '') ? '' : String(v).trim();
    }

    // Canonical signature of every load / intensity field.
    // Any change in any of these triggers a progression reset.
    function loadSig(ex) {
      return [
        normParam(ex.sets),
        normParam(ex.reps),
        normParam(ex.weight),
        normParam(ex.duration),
        normParam(ex.rpe),
        normParam(ex.rest),
        normParam(ex.intervals), // stored as JSON string; direct comparison is safe
      ].join('|||');
    }

    // Group all occurrences by (type + normalised name).
    const byKey = {};
    exercises.forEach(ex => {
      if (!ex || !ex.name) return; // guard against malformed rows
      const k = `${ex.type || ''}:${ex.name.trim().toLowerCase()}`;
      if (!byKey[k]) byKey[k] = [];
      byKey[k].push(ex);
    });

    const result = {};

    Object.entries(byKey).forEach(([k, exList]) => {
      // Only consider days up to and including the selected day.
      const history = exList
        .filter(e => e.day_key <= dayKey)
        .sort((a, b) => a.day_key - b.day_key);

      if (history.length === 0) return;

      // ── Progression alert ───────────────────────────────────────────────
      // Walk the sorted history and track the most recent day a load param
      // changed.  First occurrence counts as the initial "set" — if nothing
      // ever changed, lastProgressionChangeDay = first occurrence day.
      let lastProgressionChangeDay = history[0].day_key;
      for (let i = 1; i < history.length; i++) {
        if (loadSig(history[i]) !== loadSig(history[i - 1])) {
          lastProgressionChangeDay = history[i].day_key;
        }
      }
      const noProgression = (dayKey - lastProgressionChangeDay) >= 14;

      // ── Variation alert ─────────────────────────────────────────────────
      // Walk backwards through history to find the start of the current
      // unbroken streak.  A gap of >14 days between two consecutive
      // occurrences is treated as a streak break (exercise was absent long
      // enough to be considered "replaced").
      let streakStart = history[history.length - 1].day_key;
      for (let i = history.length - 2; i >= 0; i--) {
        if (history[i + 1].day_key - history[i].day_key > 14) {
          break; // streak resets; streakStart stays at history[i+1].day_key
        }
        streakStart = history[i].day_key;
      }
      const noVariation = (dayKey - streakStart) >= 14;

      result[k] = { noVariation, noProgression };
    });

    return result;
  }, [exercises, dayKey]); // dayKey in deps: alerts are relative to selected day

  // ── No patient selected ───────────────────────────────────────────────────
  if (!patient) {
    return (
      <div className="empty">
        <div className="empty-icon"><Icon name="arrowLeft" size={36} /></div>
        <div className="empty-title">Choose a patient</div>
        <div>Pick a patient from the list to see their plan.</div>
      </div>
    );
  }

  const daySourceLabel = `${DAYS[selectedDay.getDay()].slice(0,3)} — ${dayExercises.length} exercise${dayExercises.length !== 1 ? 's' : ''}`;

  const typedGroups = {};
  dayExercises.forEach(ex => {
    if (!typedGroups[ex.type]) typedGroups[ex.type] = [];
    typedGroups[ex.type].push(ex);
  });

  return (
    <div>
      {/* Date header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 2 }}>
            {isSameDay(selectedDay, today()) ? 'Today' : fmtDate(selectedDay)}
          </h2>
          <p style={{ fontSize: 13, color: 'var(--gray-500)' }}>{patient.name} — exercise plan</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
          <div className="view-toggle" role="group" aria-label="Calendar view">
            <button className={`view-toggle-btn${calView === 'week' ? ' active' : ''}`} aria-pressed={calView === 'week'} onClick={() => setCalView('week')}>Week</button>
            <button className={`view-toggle-btn${calView === 'month' ? ' active' : ''}`} aria-pressed={calView === 'month'} onClick={() => setCalView('month')}>Month</button>
          </div>
          <button className="btn btn-ghost" title="Events and treatment cycles" onClick={() => setShowCalendar(true)}><Icon name="medical" size={16} /> Medical</button>
          <div className="copy-menu-wrap">
            <button className="btn btn-ghost" aria-haspopup="menu" aria-expanded={copyMenuOpen}
              onClick={() => setCopyMenuOpen(o => !o)}><Icon name="copy" size={16} /> Copy <Icon name="chevronDown" size={14} /></button>
            {copyMenuOpen && (
              <>
                <div className="copy-menu-backdrop" onClick={() => setCopyMenuOpen(false)} />
                <div className="copy-menu" role="menu">
                  <div className="copy-menu-label">For {patient.name}</div>
                  <button role="menuitem" onClick={() => { setCopyMenuOpen(false); setCopyModal({ mode: 'day', sourceLabel: daySourceLabel, srcDayKey: dayKey }); }}>
                    This day → another day
                  </button>
                  <button role="menuitem" onClick={() => { setCopyMenuOpen(false); setCopyModal({ mode: 'week' }); }}>
                    A week → another week
                  </button>
                  <div className="copy-menu-label">To another patient</div>
                  <button role="menuitem" onClick={() => { setCopyMenuOpen(false); setCrossModal({ type: 'day', srcDayKey: dayKey, sourceLabel: daySourceLabel }); }}>
                    This day → another patient
                  </button>
                  <button role="menuitem" onClick={() => { setCopyMenuOpen(false); setCrossModal({ type: 'week', srcWeekOffset: weekOffset }); }}>
                    This week → another patient
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* "Plan updated" notification to the patient — sent only when pressed */}
      <NotifyPlanButton patient={patient} />

      {showCalendar && (
        <MedicalCalendar
          patient={patient}
          onClose={() => { setShowCalendar(false); setCalRefresh(n => n + 1); }}
        />
      )}

      {calView === 'month' ? (
        <MonthView
          exercises={exercises}
          treatmentDates={monthTreatmentDates}
          reminderDates={monthReminderDates}
          pausedDates={monthPausedDates}
          onMonthChange={(y, m) => setMonthYear({ year: y, month: m })}
        />
      ) : (
        <>
          {/* Week navigation */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <button className="icon-btn nav-arrow" aria-label="Previous week" onClick={() => setWeekOffset(o => o - 1)}>‹</button>
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--gray-700)', flex: 1, textAlign: 'center' }}>
              {weekLabel(weekOffset)}
            </span>
            <button className="icon-btn nav-arrow" aria-label="Next week" onClick={() => setWeekOffset(o => o + 1)}>›</button>
            {weekOffset !== currentWeekOffset() && <button className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => { setWeekOffset(currentWeekOffset()); setSelectedDay(today()); }}>Today</button>}
          </div>

          {/* Treatment reminder banners (dismissable) */}
          {visibleReminders.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              {visibleReminders.map((r, i) => {
                const isToday = r.occurrence_date === todayStr;
                return (
                  <div key={`${r.rule_id}|${r.occurrence_date}|${i}`} style={{
                    display: 'flex', alignItems: 'flex-start', gap: 10,
                    background: isToday ? 'var(--c-red-bg)' : 'var(--c-amber-bg)',
                    border: `1px solid ${isToday ? 'var(--c-red-line)' : 'var(--c-amber-line)'}`,
                    borderRadius: 10, padding: '10px 14px', marginBottom: 6,
                  }}>
                    <Icon name={isToday ? 'alert' : 'bell'} size={18} style={{ color: isToday ? 'var(--c-red)' : 'var(--c-amber)', marginTop: 1 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: isToday ? 'var(--c-red-text)' : 'var(--c-amber)', marginBottom: 2 }}>
                        {isToday ? 'Today — ' : ''}{r.treatment_name} · {triggerDesc(r)}
                      </div>
                      {r.message && (
                        <div style={{ fontSize: 13, color: 'var(--gray-700)' }}>{r.message}</div>
                      )}
                      <div style={{ fontSize: 11, color: 'var(--gray-400)', marginTop: 2 }}>
                        Treatment cycle: {new Date(r.cycle_date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </div>
                    </div>
                    <button
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--gray-400)', fontSize: 16, flexShrink: 0, padding: 2 }}
                      title="Dismiss this occurrence"
                      onClick={() => dismissReminder(r)}
                    >✕</button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Clinical event reminder banners */}
          {visibleEventReminders.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              {visibleEventReminders.map((r, i) => {
                const isToday  = r.reminder_date === todayStr;
                const isEvent  = r.reminder_kind === 'event_day';
                const bg       = PRIORITY_BG[r.priority]     || 'var(--c-cyan-bg)';
                const border   = PRIORITY_BORDER[r.priority] || 'var(--c-cyan-line)';
                const color    = PRIORITY_COLORS[r.priority] || 'var(--c-cyan-text)';
                const catIcon  = CATEGORY_ICONS[r.category]  || 'calendar';
                return (
                  <div key={`${r.event_id}|${r.occurrence_date}|${r.reminder_kind}|${i}`} style={{
                    display: 'flex', alignItems: 'flex-start', gap: 10,
                    background: bg, border: `1px solid ${border}`,
                    borderRadius: 10, padding: '10px 14px', marginBottom: 6,
                  }}>
                    <Icon name={isToday ? (isEvent ? catIcon : 'bell') : catIcon} size={18} style={{ color, marginTop: 1 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color, marginBottom: 2 }}>
                        {isToday && <span>Today — </span>}
                        {eventReminderLabel(r)}
                        {r.event_type && <span style={{ fontWeight: 400, color: 'var(--gray-500)', marginLeft: 6 }}>({r.event_type})</span>}
                      </div>
                      {r.notes && <div style={{ fontSize: 13, color: 'var(--gray-700)' }}>{r.notes}</div>}
                      <div style={{ fontSize: 11, color: 'var(--gray-400)', marginTop: 2 }}>
                        {r.reminder_kind === 'before' && `Event on ${new Date(r.occurrence_date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}
                        {r.reminder_kind === 'after'  && `Event was on ${new Date(r.occurrence_date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}
                      </div>
                    </div>
                    <button
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--gray-400)', fontSize: 16, flexShrink: 0, padding: 2 }}
                      title="Dismiss this occurrence"
                      onClick={() => dismissEvent(r)}
                    >✕</button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Day strip */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 24, flexWrap: 'wrap' }}>
            {weekDays.map(d => {
              const key        = dateToKey(d);
              const dateStr    = localDateStr(d);
              const isToday    = isSameDay(d, today());
              const isSelected = isSameDay(d, selectedDay);
              const hasPlan    = hasExercise(d);
              const txList        = treatmentDates[dateStr];
              const visibleTxList = txList ? txList.filter(t => (t.display_mode || 'standard') !== 'hidden') : [];
              const hasTx         = visibleTxList.length > 0;
              const subtleOnly    = hasTx && visibleTxList.every(t => t.display_mode === 'subtle');
              const isStartDay    = hasTx && visibleTxList.some(t => t.day_of_span === 1);
              const rmList     = reminderDates[dateStr];
              const hasRm      = rmList && rmList.length > 0;
              const pmList     = pausedDates[dateStr];
              const hasPause   = pmList && pmList.length > 0;
              const evList     = eventWeekData.markers[dateStr];
              const hasEv      = evList && evList.length > 0;
              const evPriority = hasEv
                ? (evList.some(e => e.priority === 'important') ? 'important'
                  : evList.some(e => e.priority === 'caution')  ? 'caution' : 'info')
                : null;
              return (
                <button key={key}
                  className={`day-tab${isSelected ? ' active' : ''}`}
                  onClick={() => setSelectedDay(d)}
                  style={{ position: 'relative', paddingBottom: (hasTx || hasRm || hasEv) ? 4 : undefined }}
                >
                  {DAYS[d.getDay()].slice(0, 3)} {d.getDate()}

                  {/* Today indicator dot */}
                  {isToday && !isSelected && (
                    <span style={{ position: 'absolute', top: -4, right: -4, width: 8, height: 8, borderRadius: '50%', background: 'var(--blue)', border: '2px solid white' }} />
                  )}

                  {/* Exercise dot */}
                  {hasPlan && <span className="rdot" />}

                  {/* Treatment day badge — 🎗️ for start days, pill for continuation, dot for subtle-only */}
                  {hasTx && (
                    <span
                      style={{ display: 'block', lineHeight: 1, marginTop: 3, textAlign: 'center' }}
                      onMouseEnter={e => { e.stopPropagation(); setTreatmentTooltip({ dateStr, rect: e.currentTarget.getBoundingClientRect() }); setReminderTooltip(null); }}
                      onMouseLeave={() => setTreatmentTooltip(null)}
                    >
                      {subtleOnly
                        ? <span style={{ display: 'inline-block', width: 4, height: 4, borderRadius: '50%', background: 'var(--c-muted)', verticalAlign: 'middle' }} />
                        : isStartDay
                          ? <Icon name="ribbon" size={12} style={{ color: 'var(--c-red-text)' }} />
                          : <span style={{ display: 'inline-block', width: 14, height: 3, background: 'var(--c-red-line)', borderRadius: 2, verticalAlign: 'middle' }} />
                      }
                    </span>
                  )}

                  {/* Reminder day badge (🔔) */}
                  {hasRm && (
                    <span
                      style={{ display: 'block', fontSize: 10, lineHeight: 1, marginTop: 2, textAlign: 'center', opacity: 0.85 }}
                      onMouseEnter={e => { e.stopPropagation(); setReminderTooltip({ dateStr, rect: e.currentTarget.getBoundingClientRect() }); setTreatmentTooltip(null); }}
                      onMouseLeave={() => setReminderTooltip(null)}
                    ><Icon name="bell" size={11} style={{ color: 'var(--c-amber-text)' }} /></span>
                  )}

                  {/* Pause badge (⏸) — only when no active treatment badge shown */}
                  {hasPause && !hasTx && (
                    <span
                      style={{ display: 'block', fontSize: 10, lineHeight: 1, marginTop: 2, textAlign: 'center', opacity: 0.7 }}
                      title={pmList.map(p => `${p.name} — on hold`).join(', ')}
                    ><Icon name="pause" size={11} style={{ color: 'var(--c-muted)' }} /></span>
                  )}

                  {/* Clinical event badge */}
                  {hasEv && (
                    <span
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, marginTop: 2 }}
                      onMouseEnter={e => { e.stopPropagation(); setEventTooltip({ dateStr, rect: e.currentTarget.getBoundingClientRect() }); }}
                      onMouseLeave={() => setEventTooltip(null)}
                    >
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: PRIORITY_COLORS[evPriority] || 'var(--c-cyan)', display: 'inline-block' }} />
                      <Icon name={CATEGORY_ICONS[evList[0].category] || 'calendar'} size={11} style={{ color: PRIORITY_COLORS[evPriority] || 'var(--c-cyan)' }} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Phones and tablets have no mouse to show the tooltips above, so the chosen day's
              treatments, reminders and events are written out under the day strip instead */}
          {(() => {
            const ds   = localDateStr(selectedDay);
            const txs  = (treatmentDates[ds] || []).filter(t => (t.display_mode || 'standard') !== 'hidden');
            const pms  = pausedDates[ds] || [];
            const rms  = reminderDates[ds] || [];
            const evs  = eventWeekData.markers[ds] || [];
            if (!txs.length && !pms.length && !rms.length && !evs.length) return null;
            return (
              <div className="day-info" role="note" aria-label="This day">
                {txs.map((t, i) => (
                  <div key={`t${i}`} className="day-info-row">
                    <span className="day-info-k">Treatment</span>
                    <span dir="auto">{t.name}{t.duration_days > 1 ? ` · day ${t.day_of_span} of ${t.duration_days}` : ''}{t.notes ? ` · ${t.notes}` : ''}</span>
                  </div>
                ))}
                {pms.map((pm, i) => (
                  <div key={`p${i}`} className="day-info-row">
                    <span className="day-info-k">On hold</span>
                    <span dir="auto">{pm.name}</span>
                  </div>
                ))}
                {rms.map((r, i) => (
                  <div key={`r${i}`} className="day-info-row">
                    <span className="day-info-k">Reminder</span>
                    <span dir="auto">{[r.message, r.treatment_name, r.timing].filter(Boolean).join(' · ')}</span>
                  </div>
                ))}
                {evs.map((ev, i) => (
                  <div key={`e${i}`} className="day-info-row">
                    <span className="day-info-k" style={{ color: PRIORITY_COLORS[ev.priority] || undefined }}>Event</span>
                    <span dir="auto">
                      {ev.title}
                      {ev.reminder_kind === 'before' || ev.reminder_kind === 'after' ? ` (${ev.offset_value} ${ev.offset_unit} ${ev.reminder_kind})` : ''}
                      {ev.event_type ? ` · ${ev.event_type}` : ''}
                      {ev.notes ? ` · ${ev.notes}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            );
          })()}

          {/* Treatment day tooltip */}
          {treatmentTooltip && treatmentDates[treatmentTooltip.dateStr] && (
            <div style={{
              position: 'fixed',
              top:  treatmentTooltip.rect.bottom + 8,
              left: Math.min(treatmentTooltip.rect.left, window.innerWidth - 270),
              zIndex: 9999,
              background: 'var(--c-card)',
              border: '1px solid var(--c-red-line)',
              borderRadius: 10,
              padding: '10px 14px',
              boxShadow: '0 4px 20px rgba(0,0,0,0.13)',
              minWidth: 200,
              maxWidth: 270,
              pointerEvents: 'none',
            }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-red-text)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Treatment day
              </div>
              {treatmentDates[treatmentTooltip.dateStr].map((t, i) => {
                const isHidden = t.display_mode === 'hidden';
                const isSubtle = t.display_mode === 'subtle';
                return (
                  <div key={i} style={{ marginBottom: i < treatmentDates[treatmentTooltip.dateStr].length - 1 ? 8 : 0, opacity: isHidden ? 0.6 : 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: isHidden ? 'var(--gray-500)' : undefined }}>
                      {t.name}
                      {isHidden && <span style={{ fontSize: 10, fontWeight: 400, color: 'var(--c-muted)', marginLeft: 5 }}>(background)</span>}
                      {isSubtle && <span style={{ fontSize: 10, fontWeight: 400, color: 'var(--c-muted)', marginLeft: 5 }}>(subtle)</span>}
                    </div>
                    {t.treatment_type && (
                      <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{t.treatment_type}</div>
                    )}
                    {t.duration_days > 1 && (
                      <div style={{ fontSize: 11, color: 'var(--c-red-text)', fontWeight: 600, marginTop: 2 }}>
                        Day {t.day_of_span} of {t.duration_days}
                      </div>
                    )}
                    {t.notes && (
                      <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 2 }}>{t.notes}</div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Reminder day tooltip */}
          {reminderTooltip && reminderDates[reminderTooltip.dateStr] && (
            <div style={{
              position: 'fixed',
              top:  reminderTooltip.rect.bottom + 8,
              left: Math.min(reminderTooltip.rect.left, window.innerWidth - 290),
              zIndex: 9999,
              background: 'var(--c-card)',
              border: '1px solid var(--c-amber-line)',
              borderRadius: 10,
              padding: '10px 14px',
              boxShadow: '0 4px 20px rgba(0,0,0,0.13)',
              minWidth: 210,
              maxWidth: 290,
              pointerEvents: 'none',
            }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-amber-text)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Reminder
              </div>
              {reminderDates[reminderTooltip.dateStr].map((r, i) => (
                <div key={i} style={{ marginBottom: i < reminderDates[reminderTooltip.dateStr].length - 1 ? 8 : 0 }}>
                  {r.message && (
                    <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--gray-800)', marginBottom: 2 }}>{r.message}</div>
                  )}
                  <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>
                    {r.treatment_name} · {r.timing}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Clinical event day tooltip */}
          {eventTooltip && eventWeekData.markers[eventTooltip.dateStr] && (
            <div style={{
              position: 'fixed',
              top:  eventTooltip.rect.bottom + 8,
              left: Math.min(eventTooltip.rect.left, window.innerWidth - 280),
              zIndex: 9999,
              background: 'var(--c-card)',
              border: '1px solid var(--gray-200)',
              borderRadius: 10,
              padding: '10px 14px',
              boxShadow: '0 4px 20px rgba(0,0,0,0.13)',
              minWidth: 220,
              maxWidth: 300,
              pointerEvents: 'none',
            }}>
              {eventWeekData.markers[eventTooltip.dateStr].map((ev, i) => {
                const borderColor = PRIORITY_BORDER[ev.priority] || 'var(--c-cyan-line)';
                const textColor   = PRIORITY_COLORS[ev.priority] || 'var(--c-cyan-text)';
                const icon        = CATEGORY_ICONS[ev.category]  || 'calendar';
                const isReminder  = ev.reminder_kind === 'before' || ev.reminder_kind === 'after';
                return (
                  <div key={i} style={{ marginBottom: i < eventWeekData.markers[eventTooltip.dateStr].length - 1 ? 10 : 0, borderLeft: `3px solid ${borderColor}`, paddingLeft: 8 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: textColor }}>
                      <Icon name={icon} size={14} style={{ marginRight: 4, marginTop: -2 }} />{ev.title}
                      {isReminder && (
                        <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--gray-400)', marginLeft: 4 }}>
                          ({`${ev.offset_value} ${ev.offset_unit} ${ev.reminder_kind}`})
                        </span>
                      )}
                    </div>
                    {ev.event_type && <div style={{ fontSize: 11, color: 'var(--gray-500)' }}>{ev.event_type}</div>}
                    {ev.notes      && <div style={{ fontSize: 11, color: 'var(--gray-400)', marginTop: 2 }}>{ev.notes}</div>}
                  </div>
                );
              })}
            </div>
          )}

          {/* Exercises for selected day */}
          {loading ? (
            <Loading label="Loading the plan" />
          ) : loadError ? (
            <div className="empty">
              <div className="empty-icon"><Icon name="alert" size={36} /></div>
              <div className="empty-title">The plan did not load</div>
              <div>Check the internet connection and try again.</div>
              <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={load}>Try again</button>
            </div>
          ) : Object.keys(typedGroups).length === 0 ? (
            <div className="empty">
              <div className="empty-icon"><Icon name="plan" size={36} /></div>
              <div className="empty-title">Nothing planned yet</div>
              <div>Add an exercise for this day, or use Rules to fill it in.</div>
              <div className="plan-actions" style={{ marginTop: 16, justifyContent: 'center' }}>
                <button className="btn btn-primary" onClick={() => setShowAdd(true)}>+ Add Exercise</button>
                <button className="btn btn-soft" onClick={() => setShowGlobalRules(true)} title="Global Rules"><Icon name="bolt" size={16} /> Rules</button>
              </div>
            </div>
          ) : (
            <>
              {/* ── Selection toolbar ────────────────────────────────────── */}
              {selectMode ? (
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                  background: 'var(--c-cyan-bg)', border: '1px solid var(--c-cyan-line)',
                  borderRadius: 10, padding: '8px 12px', marginBottom: 14,
                }}>
                  <button
                    className="btn btn-ghost"
                    style={{ fontSize: 12, color: 'var(--c-cyan-text)' }}
                    onClick={() => setSelectedIds(new Set(dayExercises.map(e => e.instance_id)))}
                  >
                    Select all
                  </button>
                  <span style={{ color: 'var(--gray-300)', userSelect: 'none' }}>|</span>
                  <span style={{ fontSize: 12, color: 'var(--gray-500)', flex: 1 }}>
                    {selectedIds.size} selected
                  </span>
                  <button
                    className="btn btn-ghost"
                    style={{ fontSize: 12 }}
                    onClick={exitSelectMode}
                  >
                    Cancel
                  </button>
                  <button
                    className="btn btn-primary"
                    style={{ fontSize: 12, padding: '5px 12px' }}
                    disabled={selectedIds.size === 0}
                    onClick={() => setCopySelectedOpen(true)}
                  >
                    <Icon name="copy" size={15} /> Copy selected ({selectedIds.size})
                  </button>
                  <button
                    className="btn"
                    style={{
                      fontSize: 12, background: selectedIds.size === 0 ? 'var(--gray-200)' : 'var(--c-red)',
                      color: selectedIds.size === 0 ? 'var(--gray-400)' : '#000',
                      border: 'none', borderRadius: 8, padding: '5px 12px', cursor: selectedIds.size === 0 ? 'default' : 'pointer',
                    }}
                    disabled={selectedIds.size === 0}
                    onClick={() => setConfirmBulkDelete(true)}
                  >
                    <Icon name="trash" size={15} /> Delete selected ({selectedIds.size})
                  </button>
                </div>
              ) : null}

              {/* ── Patient Changes summary ─────────────────────────────── */}
              {dayChanges.length > 0 && (
                <div style={{
                  marginBottom: 20,
                  border: `1px solid ${unackedCount > 0 ? 'var(--c-amber-line)' : 'var(--c-line)'}`,
                  borderRadius: 12,
                  overflow: 'hidden',
                }}>
                  {/* Header */}
                  <div
                    style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      padding: '10px 14px', cursor: 'pointer',
                      background: unackedCount > 0 ? 'var(--c-amber-bg)' : 'var(--c-surface-2)',
                    }}
                    onClick={() => setShowChanges(s => !s)}
                  >
                    <span style={{ fontSize: 15 }}>✏️</span>
                    <span style={{ fontWeight: 700, fontSize: 13, color: unackedCount > 0 ? 'var(--c-amber)' : 'var(--gray-600)', flex: 1 }}>
                      Patient Changes
                    </span>
                    {unackedCount > 0 && (
                      <span style={{ background: 'var(--c-orange)', color: '#000', borderRadius: 9999, padding: '1px 9px', fontSize: 11, fontWeight: 700 }}>
                        {unackedCount} new
                      </span>
                    )}
                    {unackedCount === 0 && (
                      <span style={{ fontSize: 11, color: 'var(--c-lime-text)', fontWeight: 600 }}>✓ All reviewed</span>
                    )}
                    {unackedCount > 0 && showChanges && (
                      <button
                        style={{ fontSize: 11, color: 'var(--c-cyan-text)', background: 'none', border: '1px solid var(--c-cyan-line)', borderRadius: 6, padding: '2px 9px', cursor: 'pointer', marginLeft: 4 }}
                        onClick={e => { e.stopPropagation(); ackAllChanges(); }}
                      >
                        Keep plan for all
                      </button>
                    )}
                    <span style={{ fontSize: 11, color: 'var(--gray-400)', marginLeft: 2 }}>{showChanges ? '▲' : '▼'}</span>
                  </div>

                  {/* Body */}
                  {showChanges && (
                    <div style={{ padding: '8px 14px 12px', background: 'var(--c-card)' }}>
                      {dayChanges.map(({ ex, diffs }) => {
                        const acked = !!ackedChanges[ex.instance_id];
                        return (
                          <div key={ex.instance_id} style={{
                            padding: '10px 12px', marginBottom: 8, borderRadius: 10,
                            background: acked ? 'var(--c-surface-2)' : 'var(--c-amber-bg)',
                            border: `1px solid ${acked ? 'var(--c-line)' : 'var(--c-amber-line)'}`,
                            opacity: acked ? 0.75 : 1,
                          }}>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontWeight: 700, fontSize: 13, color: acked ? 'var(--gray-500)' : 'var(--gray-900)', marginBottom: 5 }}>
                                  {acked && <span style={{ color: 'var(--c-lime-text)', marginRight: 5 }}>✓</span>}
                                  {ex.name}
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                  {diffs.map(d => (
                                    <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                                      <Icon name={d.icon} size={14} style={{ color: 'var(--gray-500)' }} />
                                      <span style={{ color: acked ? 'var(--gray-400)' : (d.type === 'removed' ? 'var(--c-red)' : d.type === 'added' ? 'var(--c-lime)' : 'var(--c-amber)'), fontWeight: acked ? 400 : 600 }}>
                                        {d.label}
                                      </span>
                                      <span style={{ fontSize: 11, color: 'var(--gray-400)', fontStyle: 'italic' }}>(patient)</span>
                                    </div>
                                  ))}
                                </div>
                                {dayReport?.submitted_at && (
                                  <div style={{ fontSize: 11, color: 'var(--gray-400)', marginTop: 5 }}>
                                    {new Date(dayReport.submitted_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                  </div>
                                )}
                              </div>
                            </div>
                            {(() => {
                              const st = applied[ex.instance_id];
                              const canApply = diffs.some(d => d.type !== 'rpe');
                              if (st?.n != null) {
                                return (
                                  <div className="pchg-done">
                                    {st.n > 0
                                      ? `Applied to plan: ${st.n} later ${st.n === 1 ? 'day' : 'days'} now use the patient's numbers.`
                                      : 'No later days with this exercise in the plan yet, so nothing changed.'}
                                  </div>
                                );
                              }
                              if (acked) return null;
                              return (
                                <>
                                  <div className="pchg-actions">
                                    {canApply && (
                                      <button className="btn btn-primary" disabled={st?.busy}
                                        onClick={() => applyChange(ex.instance_id)}>
                                        {st?.busy ? 'Applying…' : 'Apply to plan'}
                                      </button>
                                    )}
                                    <button className="btn btn-soft" disabled={st?.busy}
                                      onClick={() => ackChange(ex.instance_id)}>
                                      Keep plan
                                    </button>
                                  </div>
                                  {canApply && <div className="pchg-hint">Apply changes this exercise on the later days already in the plan.</div>}
                                  {st?.error && <div className="pchg-err">{st.error}</div>}
                                </>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {Object.entries(typedGroups).map(([type, exs]) => {
                const meta = TYPE_META[type];
                return (
                  <div key={type} style={{ marginBottom: 20 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                      <Icon name={meta.iconName} size={18} style={{ color: meta.ring || meta.color }} />
                      <span style={{ fontWeight: 800, fontSize: 18, color: 'var(--gray-900)' }}>{meta.label}</span>
                    </div>
                    {exs.map(ex => {
                      const alertKey = `${ex.type || ''}:${(ex.name || '').trim().toLowerCase()}`;
                      const alerts   = exerciseAlerts[alertKey] || {};
                      return (
                        <ExerciseCard key={ex.instance_id} ex={ex}
                          noProgression={!!alerts.noProgression}
                          noVariation={!!alerts.noVariation}
                          patientModified={patientModifiedIds.has(ex.instance_id)}
                          patientDone={patientDoneIds.has(ex.instance_id)}
                          autoFilled={autoFilledIds.has(ex.instance_id)}
                          overridden={overriddenIds.has(ex.instance_id)}
                          selectMode={selectMode}
                          selected={selectedIds.has(ex.instance_id)}
                          onToggleSelect={() => toggleSelect(ex.instance_id)}
                          onEdit={updated => editExercise(ex, updated)}
                          onDelete={() => deleteExercise(ex)}
                          onCopy={() => handleCopyExercise(ex)}
                          onCrossPatientCopy={() => setCrossModal({ type: 'exercise', instanceId: ex.instance_id, srcDayKey: dayKey, sourceLabel: ex.name })}
                          rating={getExRating(ex.name)}
                          diffs={exerciseDiffs[ex.instance_id] || []}
                          did={sessionData[ex.instance_id] || null}
                          diffsAcked={!!ackedChanges[ex.instance_id]}
                        />
                      );
                    })}
                  </div>
                );
              })}

              {!selectMode && (
                <div className="plan-actions">
                  <button className="btn btn-primary" onClick={() => setShowAdd(true)}>+ Add Exercise</button>
                  <button className="btn btn-soft" onClick={() => setSelectMode(true)}>
                    <Icon name="checkSquare" size={16} /> Select
                  </button>
                  <button className="btn btn-soft" onClick={() => setShowGlobalRules(true)} title="Global Rules">
                    <Icon name="bolt" size={16} /> Rules
                  </button>
                </div>
              )}
            </>
          )}

          {/* ── Target Session RPE (therapist-defined) ──────────────────────── */}
          {!loading && (
            <div style={{
              marginTop: 24,
              padding: '16px 18px',
              background: 'var(--card)',
              borderRadius: 18,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <Icon name="target" size={18} style={{ color: 'var(--gray-700)' }} />
                <span style={{ fontWeight: 800, fontSize: 16, color: 'var(--gray-900)' }}>Target Session RPE</span>
                {plannedRpeSaving && (
                  <span style={{ fontSize: 11, color: 'var(--gray-500)', marginLeft: 4 }}>Saving…</span>
                )}
              </div>
              {targetTypesForDay(dayExercises).map(type => {
                const val = targetForType(plannedRpe, plannedTypes, type);
                return (
                  <div key={type} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--gray-700)', minWidth: 100 }}>
                      {TYPE_META[type]?.label || type}
                    </span>
                    <select
                      className="form-input"
                      style={{ fontSize: 13, width: 'auto', minWidth: 200 }}
                      value={val ?? ''}
                      onChange={e => savePlannedRpe(type, e.target.value === '' ? null : e.target.value)}
                    >
                      <option value="">— No target set</option>
                      {Object.entries(RPE).map(([k, v]) => (
                        <option key={k} value={k}>{k} – {v}</option>
                      ))}
                    </select>
                  </div>
                );
              })}
              <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 4 }}>
                Shown to the patient as the planned overall effort for each part of this session.
              </div>
              {ratings.plans[String(dayKey)] && (
                <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                  <span style={{ fontWeight: 600, color: 'var(--gray-600)' }}>Patient rated this day:</span>
                  <Icon name={ratings.plans[String(dayKey)] === 'liked' ? 'thumbUp' : 'thumbDown'} size={16}
                    style={{ color: ratings.plans[String(dayKey)] === 'liked' ? 'var(--c-lime)' : 'var(--c-red)' }} />
                  <span style={{ color: ratings.plans[String(dayKey)] === 'liked' ? 'var(--c-lime)' : 'var(--c-red)', fontWeight: 600 }}>
                    {ratings.plans[String(dayKey)] === 'liked' ? 'Liked' : 'Disliked'}
                  </span>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Add exercise modal */}
      {showAdd && (
        <div className="overlay">
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-hd">
              <span className="modal-title">Add Exercise</span>
              <button className="icon-btn" onClick={() => setShowAdd(false)}>✕</button>
            </div>
            <div className="modal-body">
              <ExerciseForm onSave={handleAddExercise} onClose={() => setShowAdd(false)} />
            </div>
          </div>
        </div>
      )}

      {/* Within-patient copy modal */}
      {copyModal && (
        <CopyModal
          mode={copyModal.mode}
          sourceLabel={copyModal.sourceLabel}
          srcDayKey={copyModal.srcDayKey}
          instanceId={copyModal.instanceId}
          currentWeekOffset={weekOffset}
          onCopy={doCopy}
          onClose={() => setCopyModal(null)}
        />
      )}

      {/* Cross-patient copy modal */}
      {crossModal && (
        <CrossPatientCopyModal
          mode={crossModal.type}
          sourcePatient={patient}
          sourceLabel={crossModal.sourceLabel}
          srcDayKey={crossModal.srcDayKey}
          srcWeekOffset={crossModal.type === 'week' ? crossModal.srcWeekOffset : undefined}
          instanceId={crossModal.instanceId}
          onCopy={doXCopy}
          onClose={() => setCrossModal(null)}
        />
      )}

      {/* Copy the ticked exercises */}
      {copySelectedOpen && (
        <CopySelectedModal
          patient={patient}
          srcDayKey={dayKey}
          count={selectedIds.size}
          onCopy={copySelectedExercises}
          onClose={() => setCopySelectedOpen(false)}
        />
      )}

      {/* Bulk delete confirmation modal */}
      {confirmBulkDelete && (
        <ConfirmModal
          message={`Delete ${selectedIds.size} selected exercise${selectedIds.size !== 1 ? 's' : ''}? This cannot be undone.`}
          onConfirm={bulkDeleteExercises}
          onClose={() => setConfirmBulkDelete(false)}
        />
      )}

      {/* Global Rules panel */}
      {showGlobalRules && (
        <GlobalRulesPanel
          patient={patient}
          selectedDay={selectedDay}
          dayKey={dayKey}
          weekOffset={weekOffset}
          exercises={exercises}
          onApply={handleApplyRules}
          onClose={() => setShowGlobalRules(false)}
        />
      )}

      {/* Rating alert — shown when therapist adds/copies an exercise the patient previously rated */}
      {ratingAlert && (
        <div className="overlay" onClick={() => setRatingAlert(null)}>
          <div className="modal" style={{ maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div className="modal-body" style={{ padding: '28px 24px 20px', textAlign: 'center' }}>
              <div style={{ fontSize: 36, marginBottom: 10 }}>
                <Icon name={ratingAlert.liked ? 'thumbUp' : 'thumbDown'} size={36} style={{ color: ratingAlert.liked ? 'var(--c-lime)' : 'var(--c-red)' }} />
              </div>
              <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8 }}>
                {ratingAlert.liked
                  ? `${patient.name} previously liked this exercise!`
                  : `${patient.name} previously disliked this exercise.`}
              </div>
              <div style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 6 }}>
                <strong>"{ratingAlert.name}"</strong>
              </div>
              {!ratingAlert.liked && (
                <div style={{ fontSize: 13, color: 'var(--gray-600)', marginBottom: 20 }}>
                  Are you sure you want to add it?
                </div>
              )}
              {ratingAlert.liked && (
                <div style={{ height: 20 }} />
              )}
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                <button className="btn btn-ghost" onClick={() => setRatingAlert(null)}>Cancel</button>
                <button
                  className="btn btn-primary"
                  style={{
                    background: ratingAlert.liked ? 'var(--c-lime)' : 'var(--c-amber)',
                    borderColor: ratingAlert.liked ? 'var(--c-lime)' : 'var(--c-amber)',
                    color: '#000',
                  }}
                  onClick={ratingAlert.onConfirm}
                >
                  {ratingAlert.liked ? 'Great, add it' : 'Add anyway'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
