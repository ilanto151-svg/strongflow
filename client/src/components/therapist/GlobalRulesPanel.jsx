import { useState, useEffect, useCallback } from 'react';
import Modal from '../shared/Modal';
import { uid } from '../../utils/calendar';
import { pushRules } from '../../utils/rulesSync';


const STR_BLANK = { sets: '', reps: '', weight: '', rest: '' };
const AER_BLANK = { duration: '', distance: '', speed: '', rest: '' };
const BLANK_INTERVAL = () => ({ id: uid(), intensity: '', duration: '', rpe: '', target_hr: '', equipment: '', incline: '', speed: '', description: '' });

const INTENSITY_OPTIONS = ['Warm-up', 'Easy', 'Moderate', 'Vigorous', 'Cool-down', 'Recovery', 'Sprint', 'Rest'];
const EQUIP_OPTIONS     = ['Treadmill', 'Bike (stationary)', 'Elliptical', 'Stairs / StepMill', 'Outdoor', 'Other'];

// ── Storage helpers: browser copy + server copy (see utils/rulesSync.js) ─────────
function rulesKey(pid)      { return `om_rules2_${pid}`; }
export function autoFilledKey(pid)  { return `om_autofilled_${pid}`; }
function overriddenKey(pid) { return `om_overridden_${pid}`; }

export function loadRules(pid) {
  try { return JSON.parse(localStorage.getItem(rulesKey(pid)) || '{}'); } catch { return {}; }
}
function saveRulesStore(pid, rules) {
  localStorage.setItem(rulesKey(pid), JSON.stringify(rules));
  pushRules(pid, ['rules']);
}
export function loadAutoFilled(pid) {
  try { return new Set(JSON.parse(localStorage.getItem(autoFilledKey(pid)) || '[]')); } catch { return new Set(); }
}
export function saveAutoFilled(pid, ids) {
  localStorage.setItem(autoFilledKey(pid), JSON.stringify([...ids]));
  pushRules(pid, ['autofilled']);
}
export function clearAutoFilled(pid) {
  localStorage.removeItem(autoFilledKey(pid));
  pushRules(pid, ['autofilled']);
}
export function loadOverridden(pid) {
  try { return new Set(JSON.parse(localStorage.getItem(overriddenKey(pid)) || '[]')); } catch { return new Set(); }
}
export function saveOverridden(pid, ids) {
  localStorage.setItem(overriddenKey(pid), JSON.stringify([...ids]));
  pushRules(pid, ['overridden']);
}

// ── Rule storage helpers ──────────────────────────────────────────────────────
function scopeKey(level, dayKey, bodyArea, weekOffset, weekType, exerciseId) {
  if (level === 'day')      return `day:${dayKey}`;
  if (level === 'dayGroup') return `dayGroup:${dayKey}:${bodyArea}`;
  if (level === 'week')     return `week:${weekOffset}:${weekType}`;
  if (level === 'exercise') return `exercise:${exerciseId}`;
  return 'unknown';
}

function getRuleForScope(rules, level, dayKey, bodyArea, weekOffset, weekType, exerciseId) {
  const k = scopeKey(level, dayKey, bodyArea, weekOffset, weekType, exerciseId);
  return rules.scopes?.[k] || {};
}

function persistRule(pid, level, dayKey, bodyArea, weekOffset, weekType, exerciseId, rule) {
  const rules = loadRules(pid);
  if (!rules.scopes) rules.scopes = {};
  rules.scopes[scopeKey(level, dayKey, bodyArea, weekOffset, weekType, exerciseId)] = { ...rule };
  saveRulesStore(pid, rules);
}

function clearRule(pid, level, dayKey, bodyArea, weekOffset, weekType, exerciseId) {
  const rules = loadRules(pid);
  if (!rules.scopes) return;
  delete rules.scopes[scopeKey(level, dayKey, bodyArea, weekOffset, weekType, exerciseId)];
  saveRulesStore(pid, rules);
}

// ── Interval expansion ────────────────────────────────────────────────────────
// Expand a pattern [{duration,speed,rpe,target_hr,description}, ...] × repeat → JSON string
function expandIntervals(intervalPattern, repeat) {
  const items = [];
  for (let r = 0; r < Math.max(1, repeat); r++) {
    for (const iv of intervalPattern) {
      items.push({ ...iv, id: uid() });
    }
  }
  return JSON.stringify(items);
}

function parseIntervals(str) {
  if (!str || str === '[]') return [];
  try { return JSON.parse(str); } catch { return []; }
}

// ── Interval plan: parts in order, each done once or repeated N times ──────
// e.g. Warm-up (once) → Work + Rest (×4) → Long rest (once) → Work + Rest (×4) → Cool-down (once)
const BLANK_STEP = (intensity = 'Moderate') => ({ id: uid(), intensity, duration: '', rpe: '', speed: '', incline: '' });
const BLANK_PART = (times = 1, intensity) => ({ id: uid(), times, steps: [BLANK_STEP(intensity)] });
const BLANK_PLAN = () => ({ parts: [] });

// Plans saved before parts existed ({ warmup, steps, repeat, cooldown }) open as parts
function normalizePlan(saved) {
  if (!saved) return BLANK_PLAN();
  if (Array.isArray(saved.parts)) {
    return { parts: saved.parts.map(pt => ({ ...pt, id: uid(), steps: (pt.steps || []).map(st => ({ ...st, id: uid() })) })) };
  }
  const parts = [];
  if (saved.warmup?.on) parts.push({ id: uid(), times: 1, steps: [{ ...BLANK_STEP('Warm-up'), ...saved.warmup, id: uid(), intensity: 'Warm-up' }] });
  if (saved.steps?.length) parts.push({ id: uid(), times: saved.repeat || 1, steps: saved.steps.map(st => ({ ...st, id: uid() })) });
  if (saved.cooldown?.on) parts.push({ id: uid(), times: 1, steps: [{ ...BLANK_STEP('Cool-down'), ...saved.cooldown, id: uid(), intensity: 'Cool-down' }] });
  return { parts };
}

function planHasContent(plan) {
  return plan.parts.some(pt => pt.steps.length > 0);
}

function planCount(plan) {
  return plan.parts.reduce((n, pt) => n + pt.steps.length * Math.max(1, Number(pt.times) || 1), 0);
}

function planToRows(plan) {
  const rows = [];
  for (const pt of plan.parts) {
    for (let r = 0; r < Math.max(1, Number(pt.times) || 1); r++) {
      for (const st of pt.steps) {
        rows.push({
          id: uid(), intensity: st.intensity || '', duration: st.duration || '', rpe: st.rpe || '', target_hr: '',
          equipment: '', incline: st.incline || '', speed: st.speed || '', description: '',
        });
      }
    }
  }
  return rows;
}

// ── Conflict / fill computation ───────────────────────────────────────────────
function filterByScope(exercises, level, dayKey, bodyArea, weekOffset, weekType, exerciseId) {
  return exercises.filter(ex => {
    if (level === 'exercise') return ex.instance_id === exerciseId;
    if (level === 'day')      return ex.day_key === dayKey;
    if (level === 'dayGroup') return ex.day_key === dayKey && ex.body_area === bodyArea;
    if (level === 'week') {
      const inWeek = ex.day_key >= weekOffset * 7 && ex.day_key <= weekOffset * 7 + 6;
      const typeOk = weekType ? ex.type === weekType : true;
      return inWeek && typeOk;
    }
    return true;
  });
}

function scalarFieldsFor(ex) {
  return ex.type === 'resistance'
    ? ['sets', 'reps', 'weight', 'rest']
    : ['duration', 'distance', 'speed', 'rest'];
}

// rule: { ...scalarFields, intervalExpanded?: string }
export function computeAffectedSplit(exercises, rule, level, dayKey, bodyArea, weekOffset, weekType, exerciseId) {
  const matching    = filterByScope(exercises, level, dayKey, bodyArea, weekOffset, weekType, exerciseId);
  const willFill     = [];
  const willConflict = [];

  matching.forEach(ex => {
    const fields     = scalarFieldsFor(ex);
    const toFill     = fields.filter(f => rule[f] && !ex[f]);
    const toConflict = fields.filter(f => rule[f] && ex[f] && String(ex[f]) !== String(rule[f]));

    // Interval pattern conflict/fill (aerobic only)
    if (rule.intervalExpanded && (ex.type === 'aerobic' || ex.type === 'other')) {
      const existing = parseIntervals(ex.intervals);
      if (!existing.length) {
        toFill.push('intervals');
      } else {
        toConflict.push('intervals');
      }
    }

    const updates = {
      ...Object.fromEntries(toFill.filter(f => f !== 'intervals').map(f => [f, rule[f]])),
      ...Object.fromEntries(toConflict.filter(f => f !== 'intervals').map(f => [f, rule[f]])),
    };
    if (rule.intervalExpanded && toFill.includes('intervals')) updates.intervals = rule.intervalExpanded;
    if (rule.intervalExpanded && toConflict.includes('intervals')) updates.intervals = rule.intervalExpanded;

    if (toFill.length) {
      const fillUpdates = { ...Object.fromEntries(toFill.filter(f => f !== 'intervals').map(f => [f, rule[f]])) };
      if (toFill.includes('intervals')) fillUpdates.intervals = rule.intervalExpanded;
      willFill.push({ ex, fields: toFill, updates: fillUpdates });
    }
    if (toConflict.length) {
      const conflictUpdates = { ...Object.fromEntries(toConflict.filter(f => f !== 'intervals').map(f => [f, rule[f]])) };
      if (toConflict.includes('intervals')) conflictUpdates.intervals = rule.intervalExpanded;
      willConflict.push({
        ex,
        fields:        toConflict,
        currentValues: Object.fromEntries(toConflict.map(f => f === 'intervals'
          ? [f, `${parseIntervals(ex.intervals).length} intervals`]
          : [f, ex[f]]
        )),
        updates: conflictUpdates,
      });
    }
  });

  return { willFill, willConflict };
}

// Legacy compat
export function computeAffected(exercises, rule, level, dayKey, bodyArea) {
  const { willFill } = computeAffectedSplit(exercises, rule, level, dayKey, bodyArea, 0, null, null);
  return willFill;
}

// ── Conflict resolution modal ─────────────────────────────────────────────────
function ConflictModal({ willFill, willConflict, onApplyAll, onKeepExisting, onClose }) {
  const [choosing, setChoosing] = useState(false);
  const [choices, setChoices] = useState(
    () => Object.fromEntries(willConflict.map(({ ex }) => [ex.instance_id, false]))
  );

  function toggle(id) { setChoices(c => ({ ...c, [id]: !c[id] })); }

  function applyChoices() {
    const chosen = willConflict.filter(({ ex }) => choices[ex.instance_id]);
    onApplyAll([...willFill, ...chosen]);
  }

  const fieldLabel = f => f === 'intervals' ? 'interval pattern' : f;

  if (choosing) {
    return (
      <Modal title="Choose per exercise" onClose={onClose} size="modal-sm"
        footer={<>
          <button className="btn btn-ghost" onClick={() => setChoosing(false)}>Back</button>
          <button className="btn btn-primary" onClick={applyChoices}>Apply to selected</button>
        </>}
      >
        <div style={{ fontSize: 12, color: 'var(--gray-500)', marginBottom: 10 }}>
          Tick the exercises you want to update. Unticked exercises keep their current values.
        </div>
        {willConflict.map(({ ex, fields, currentValues, updates }) => (
          <label key={ex.instance_id} style={{
            display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer',
            background: choices[ex.instance_id] ? 'var(--c-cyan-bg)' : 'var(--c-surface-2)',
            border: `1px solid ${choices[ex.instance_id] ? 'var(--c-cyan-line)' : 'var(--c-line)'}`,
            borderRadius: 8, padding: '8px 10px', marginBottom: 6,
          }}>
            <input type="checkbox" checked={choices[ex.instance_id]} onChange={() => toggle(ex.instance_id)}
              style={{ marginTop: 2, accentColor: 'var(--c-cyan)', flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--gray-800)', marginBottom: 3 }}>{ex.name}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {fields.map(f => (
                  <div key={f} style={{ fontSize: 12 }}>
                    <span style={{ color: 'var(--gray-400)' }}>{fieldLabel(f)}: </span>
                    <span style={{ color: 'var(--c-red-text)', textDecoration: 'line-through', marginRight: 4 }}>{currentValues[f]}</span>
                    <span style={{ color: 'var(--c-lime-text)' }}>→ {f === 'intervals' ? `new pattern` : updates[f]}</span>
                  </div>
                ))}
              </div>
            </div>
          </label>
        ))}
      </Modal>
    );
  }

  return (
    <Modal title="Replace existing values?" onClose={onClose} size="modal-sm"
      footer={<>
        <button className="btn btn-ghost" style={{ marginRight: 'auto' }} onClick={onKeepExisting}>Keep existing</button>
        <button className="btn btn-primary" onClick={() => onApplyAll([...willFill, ...willConflict])}>Replace</button>
      </>}
    >
      <div style={{ marginBottom: 12, fontSize: 13, color: 'var(--gray-700)' }}>
        <strong>{willConflict.length} exercise{willConflict.length !== 1 ? 's' : ''}</strong>{' '}
        already {willConflict.length !== 1 ? 'have' : 'has'} other values. Replace them with the rule, or keep them? Empty fields are filled either way.
      </div>
      {willConflict.slice(0, 5).map(({ ex, fields, currentValues, updates }) => (
        <div key={ex.instance_id} style={{ background: 'var(--c-red-bg)', border: '1px solid var(--c-red-line)', borderRadius: 8, padding: '8px 10px', marginBottom: 6 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--gray-800)', marginBottom: 3 }}>{ex.name}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {fields.map(f => (
              <div key={f} style={{ fontSize: 12 }}>
                <span style={{ color: 'var(--gray-400)' }}>{fieldLabel(f)}: </span>
                <span style={{ color: 'var(--c-red-text)', textDecoration: 'line-through', marginRight: 4 }}>{currentValues[f]}</span>
                <span style={{ color: 'var(--c-lime-text)' }}>→ {f === 'intervals' ? 'new pattern' : updates[f]}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
      {willConflict.length > 5 && <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 4 }}>…and {willConflict.length - 5} more</div>}
      {willFill.length > 0 && (
        <div style={{ marginTop: 10, fontSize: 12, color: 'var(--gray-500)', fontStyle: 'italic' }}>
          {willFill.length} other exercise{willFill.length !== 1 ? 's' : ''} with empty fields will also be filled.
        </div>
      )}
      <div style={{ marginTop: 12, fontSize: 12, color: 'var(--gray-400)', lineHeight: 1.5 }}>
        <strong>Keep existing</strong> — only fill exercises that have empty fields.<br />
        <strong>Apply to all</strong> — overwrite all conflicting exercises with the rule values.<br />
        <strong>Choose one by one</strong> — decide per exercise.
      </div>
    </Modal>
  );
}

// ── Interval plan editor ──────────────────────────────────────────────────────
function IntervalPlanEditor({ plan, onChange }) {
  const setPart = (pid, k, v) => onChange(p => ({ ...p, parts: p.parts.map(pt => pt.id === pid ? { ...pt, [k]: v } : pt) }));
  const setStep = (pid, sid, k, v) => onChange(p => ({ ...p, parts: p.parts.map(pt => pt.id !== pid ? pt
    : { ...pt, steps: pt.steps.map(st => st.id === sid ? { ...st, [k]: v } : st) }) }));
  const addStep = pid => onChange(p => ({ ...p, parts: p.parts.map(pt => pt.id === pid ? { ...pt, steps: [...pt.steps, BLANK_STEP()] } : pt) }));
  const delStep = (pid, sid) => onChange(p => ({ ...p, parts: p.parts
    .map(pt => pt.id === pid ? { ...pt, steps: pt.steps.filter(st => st.id !== sid) } : pt)
    .filter(pt => pt.steps.length > 0) }));
  const addPart = (times, intensity) => onChange(p => ({ ...p, parts: [...p.parts, BLANK_PART(times, intensity)] }));
  const delPart = pid => onChange(p => ({ ...p, parts: p.parts.filter(pt => pt.id !== pid) }));
  const total = planCount(plan);

  return (
    <div className="ivp">
      <div className="ivp-title">Intervals (optional)</div>
      {plan.parts.map((pt, pi) => (
        <div key={pt.id} className="ivp-box on">
          <div className="ivp-part-hd">
            <span className="ivp-part-name">Part {pi + 1}</span>
            <select className="form-input" value={Number(pt.times) > 1 ? 'repeat' : 'once'}
              onChange={e => setPart(pt.id, 'times', e.target.value === 'once' ? 1 : Math.max(2, Number(pt.times) || 2))}>
              <option value="once">Once</option>
              <option value="repeat">Repeat</option>
            </select>
            {Number(pt.times) > 1 && (
              <label className="ivp-repeat">
                <input className="form-input" type="number" min="2" max="20" value={pt.times}
                  onChange={e => setPart(pt.id, 'times', Math.max(2, parseInt(e.target.value) || 2))} />
                times
              </label>
            )}
            <button type="button" className="int-del-btn" style={{ marginLeft: 'auto' }} aria-label={`Delete part ${pi + 1}`} onClick={() => delPart(pt.id)}>✕</button>
          </div>
          {pt.steps.map((st, si) => (
            <div key={st.id} className="ivp-step">
              <div className="ivp-step-hd">
                <select className="form-input" value={st.intensity} onChange={e => setStep(pt.id, st.id, 'intensity', e.target.value)}>
                  {INTENSITY_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
                {pt.steps.length > 1 && (
                  <button type="button" className="int-del-btn" aria-label={`Delete step ${si + 1}`} onClick={() => delStep(pt.id, st.id)}>✕</button>
                )}
              </div>
              <div className="ivp-fields">
                <label>Duration<input className="form-input" value={st.duration} placeholder="e.g. 2 min" onChange={e => setStep(pt.id, st.id, 'duration', e.target.value)} /></label>
                <label>RPE<input className="form-input" type="number" min="1" max="10" value={st.rpe} placeholder="1-10" onChange={e => setStep(pt.id, st.id, 'rpe', e.target.value)} /></label>
                <label>Speed<input className="form-input" value={st.speed} placeholder="e.g. 6 km/h" onChange={e => setStep(pt.id, st.id, 'speed', e.target.value)} /></label>
                <label>Incline<input className="form-input" value={st.incline} placeholder="e.g. 2%" onChange={e => setStep(pt.id, st.id, 'incline', e.target.value)} /></label>
              </div>
            </div>
          ))}
          <button type="button" className="btn btn-ghost" style={{ fontSize: 13, marginTop: 6 }} onClick={() => addStep(pt.id)}>+ Add step to part {pi + 1}</button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-ghost" style={{ fontSize: 13 }} onClick={() => addPart(1, plan.parts.length ? 'Rest' : 'Warm-up')}>+ Once</button>
        <button type="button" className="btn btn-ghost" style={{ fontSize: 13 }} onClick={() => addPart(4)}>+ Repeat</button>
      </div>
      {total > 0 && <div className="ivp-total">{total} intervals in all, in this order</div>}
    </div>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────
export default function GlobalRulesPanel({
  patient, selectedDay, dayKey, weekOffset, exercises, onApply, onClose,
}) {
  const dayLabel = selectedDay.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });

  const [level,      setLevel]      = useState('day');
  const [bodyArea,   setBodyArea]   = useState('');
  const weekType = null; // "This week" covers strength and aerobic together
  const [exerciseId, setExerciseId] = useState('');

  const [strRule, setStrRule] = useState({ ...STR_BLANK });
  const [aerRule, setAerRule] = useState({ ...AER_BLANK });

  // Interval plan (aerobic): warm-up once, repeating steps, cool-down once
  const [plan, setPlan] = useState(BLANK_PLAN);

  const [conflictData, setConflictData] = useState(null);

  
  const intervalExpanded = planHasContent(plan) ? JSON.stringify(planToRows(plan)) : null;



  // Load saved rule whenever scope changes
  useEffect(() => {
    const saved = getRuleForScope(loadRules(patient.id), level, dayKey, bodyArea, weekOffset, weekType, exerciseId);
    setStrRule({ ...STR_BLANK, sets: saved.sets || '', reps: saved.reps || '', weight: saved.weight || '', rest: saved.rest_strength ?? saved.rest ?? '' });
    setAerRule({ ...AER_BLANK, duration: saved.duration || '', rest: saved.rest_aerobic ?? saved.rest ?? '' });
    setPlan(normalizePlan(saved.intervalPlan));
  }, [level, bodyArea, weekType, exerciseId, dayKey, weekOffset, patient.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Strength values go to strength exercises and aerobic values to aerobic ones,
  // so the two "Rest" fields never overwrite each other.
  const strSplit = computeAffectedSplit(exercises.filter(e => e.type === 'resistance'), strRule,
    level, dayKey, bodyArea, weekOffset, weekType, exerciseId);
  const aerSplit = computeAffectedSplit(exercises.filter(e => e.type === 'aerobic' || e.type === 'other'),
    { ...aerRule, ...(intervalExpanded ? { intervalExpanded } : {}) },
    level, dayKey, bodyArea, weekOffset, weekType, exerciseId);
  const preview   = [...strSplit.willFill, ...aerSplit.willFill];
  const conflicts = [...strSplit.willConflict, ...aerSplit.willConflict];

  const hasAnyField = Object.values({ ...strRule, ...aerRule }).some(v => v !== '') || planHasContent(plan);
  const scopeReady = (level !== 'dayGroup' || bodyArea) && (level !== 'exercise' || exerciseId);
  const canApply = hasAnyField && scopeReady;

  function handleClear() {
    clearRule(patient.id, level, dayKey, bodyArea, weekOffset, weekType, exerciseId);
    setStrRule({ ...STR_BLANK });
    setAerRule({ ...AER_BLANK });
    setPlan(BLANK_PLAN());
  }

  function handleApplyClick() {
    // Save to localStorage including interval pattern
    const savePayload = { sets: strRule.sets, reps: strRule.reps, weight: strRule.weight, duration: aerRule.duration,
      rest_strength: strRule.rest, rest_aerobic: aerRule.rest };
    if (planHasContent(plan)) savePayload.intervalPlan = plan;
    persistRule(patient.id, level, dayKey, bodyArea, weekOffset, weekType, exerciseId, savePayload);

    if (conflicts.length > 0) {
      setConflictData({ willFill: preview, willConflict: conflicts });
    } else {
      onApply(preview);
      onClose();
    }
  }

  function handleConflictResolved(toApply) {
    setConflictData(null);
    onApply(toApply);
    onClose();
  }

  const strField = (key, label, placeholder = '') => (
    <div className="form-row" key={key}>
      <label className="form-label">{label}</label>
      <input className="form-input" value={strRule[key]}
        onChange={e => setStrRule(r => ({ ...r, [key]: e.target.value }))}
        placeholder={placeholder || 'leave blank to skip'} />
    </div>
  );

  const aerField = (key, label, placeholder = '') => (
    <div className="form-row" key={key}>
      <label className="form-label">{label}</label>
      <input className="form-input" value={aerRule[key]}
        onChange={e => setAerRule(r => ({ ...r, [key]: e.target.value }))}
        placeholder={placeholder || 'leave blank to skip'} />
    </div>
  );

  // "This day" and "This week" both cover strength and aerobic exercises
  const showStrength = true;
  const showAerobic  = true;

  const totalPreview  = preview.length;
  const conflictCount = conflicts.length;

  return (
    <>
      <Modal
        title="Global Rules"
        onClose={onClose}
        size="modal-sm"
        footer={<>
          <button className="btn btn-ghost" style={{ marginRight: 'auto' }} onClick={handleClear}>Clear rule</button>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleApplyClick} disabled={!canApply}>
            Apply ({totalPreview} fill{totalPreview !== 1 ? 's' : ''}
            {conflictCount > 0 ? `, ${conflictCount} conflict${conflictCount !== 1 ? 's' : ''}` : ''})
          </button>
        </>}
      >
        {/* ── Scope selector ── */}
        <div className="form-row">
          <label className="form-label">Apply to</label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[
              ['day',  `This day (${dayLabel})`],
              ['week', 'This week'],
            ].map(([val, lbl]) => (
              <button key={val}
                className={`day-tab${level === val ? ' active' : ''}`}
                style={{ fontSize: 12, padding: '5px 10px' }}
                onClick={() => setLevel(val)}
              >{lbl}</button>
            ))}
          </div>
        </div>

        {/* ── Strength section ── */}
        {showStrength && (
          <>
            <div style={{ margin: '12px 0 6px', fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              Strength exercises
            </div>
            <div className="ex-grid" style={{ marginBottom: 8 }}>
              {strField('sets',   'Sets')}
              {strField('reps',   'Reps')}
              {strField('weight', 'Weight', 'kg / lb')}
              {strField('rest',   'Rest',   'e.g. 60s')}
            </div>
          </>
        )}

        {/* ── Aerobic section ── */}
        {showAerobic && (
          <>
            <div style={{ marginBottom: 6, fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              Aerobic / Other exercises
            </div>
            <div className="ex-grid" style={{ marginBottom: 10 }}>
              {aerField('duration', 'Duration', 'e.g. 20 min')}
              {aerField('rest',     'Rest', 'e.g. 2 min')}
            </div>
            <IntervalPlanEditor plan={plan} onChange={setPlan} />

          </>
        )}

        {/* ── Preview ── */}
        {totalPreview > 0 && (
          <div style={{ marginTop: 8, background: 'var(--c-lime-bg)', border: '1px solid var(--c-lime-line)', borderRadius: 8, padding: '8px 12px', fontSize: 12 }}>
            <div style={{ fontWeight: 700, color: 'var(--c-lime-text)', marginBottom: 4 }}>
              Will fill {totalPreview} exercise{totalPreview !== 1 ? 's' : ''}:
            </div>
            {preview.slice(0, 5).map(({ ex, fields }) => (
              <div key={ex.instance_id} style={{ color: 'var(--c-lime-text)', marginBottom: 2 }}>
                • {ex.name} — <span style={{ fontStyle: 'italic' }}>{fields.map(f => f === 'intervals' ? 'interval pattern' : f).join(', ')}</span>
              </div>
            ))}
            {totalPreview > 5 && <div style={{ color: 'var(--c-lime-text)' }}>…and {totalPreview - 5} more</div>}
          </div>
        )}

        {conflictCount > 0 && (
          <div style={{ marginTop: 8, background: 'var(--c-red-bg)', border: '1px solid var(--c-red-line)', borderRadius: 8, padding: '8px 12px', fontSize: 12 }}>
            <div style={{ fontWeight: 700, color: 'var(--c-red-text)', marginBottom: 2 }}>
              {conflictCount} exercise{conflictCount !== 1 ? 's already have' : ' already has'} other values
            </div>
            <div style={{ color: 'var(--c-red-text)' }}>After Apply you choose: replace them or keep them.</div>
          </div>
        )}

        {hasAnyField && totalPreview === 0 && conflictCount === 0 && (
          <div style={{ marginTop: 10, fontSize: 12, color: 'var(--gray-400)', fontStyle: 'italic' }}>
            All matching exercises already have values — nothing to fill.
          </div>
        )}

        <div style={{ marginTop: 12, fontSize: 12, color: 'var(--gray-400)', lineHeight: 1.5 }}>
          Fills only <strong>empty</strong> fields. If an exercise already has a value, you are asked first.
        </div>
      </Modal>

      {conflictData && (
        <ConflictModal
          willFill={conflictData.willFill}
          willConflict={conflictData.willConflict}
          onApplyAll={handleConflictResolved}
          onKeepExisting={() => handleConflictResolved(conflictData.willFill)}
          onClose={() => setConflictData(null)}
        />
      )}
    </>
  );
}
