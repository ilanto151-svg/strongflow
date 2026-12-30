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

// ── Interval plan: warm-up once at the start, steps that repeat, cool-down once at the end ──
const BLANK_ONCE = { on: false, duration: '', rpe: '', speed: '', incline: '' };
const BLANK_STEP = () => ({ id: uid(), intensity: 'Moderate', duration: '', rpe: '', speed: '', incline: '' });
const BLANK_PLAN = () => ({ warmup: { ...BLANK_ONCE }, steps: [], repeat: 1, cooldown: { ...BLANK_ONCE } });

function planHasContent(plan) {
  return plan.warmup.on || plan.cooldown.on || plan.steps.length > 0;
}

function planToRows(plan) {
  const row = (intensity, p) => ({
    id: uid(), intensity, duration: p.duration || '', rpe: p.rpe || '', target_hr: '',
    equipment: '', incline: p.incline || '', speed: p.speed || '', description: '',
  });
  const rows = [];
  if (plan.warmup.on) rows.push(row('Warm-up', plan.warmup));
  for (let r = 0; r < Math.max(1, Number(plan.repeat) || 1); r++) {
    for (const st of plan.steps) rows.push(row(st.intensity || 'Moderate', st));
  }
  if (plan.cooldown.on) rows.push(row('Cool-down', plan.cooldown));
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
            background: choices[ex.instance_id] ? '#eff6ff' : '#f9fafb',
            border: `1px solid ${choices[ex.instance_id] ? '#bfdbfe' : '#e5e7eb'}`,
            borderRadius: 8, padding: '8px 10px', marginBottom: 6,
          }}>
            <input type="checkbox" checked={choices[ex.instance_id]} onChange={() => toggle(ex.instance_id)}
              style={{ marginTop: 2, accentColor: '#3b82f6', flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--gray-800)', marginBottom: 3 }}>{ex.name}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {fields.map(f => (
                  <div key={f} style={{ fontSize: 12 }}>
                    <span style={{ color: 'var(--gray-400)' }}>{fieldLabel(f)}: </span>
                    <span style={{ color: '#dc2626', textDecoration: 'line-through', marginRight: 4 }}>{currentValues[f]}</span>
                    <span style={{ color: '#16a34a' }}>→ {f === 'intervals' ? `new pattern` : updates[f]}</span>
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
        <div key={ex.instance_id} style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, padding: '8px 10px', marginBottom: 6 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--gray-800)', marginBottom: 3 }}>{ex.name}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {fields.map(f => (
              <div key={f} style={{ fontSize: 12 }}>
                <span style={{ color: 'var(--gray-400)' }}>{fieldLabel(f)}: </span>
                <span style={{ color: '#dc2626', textDecoration: 'line-through', marginRight: 4 }}>{currentValues[f]}</span>
                <span style={{ color: '#16a34a' }}>→ {f === 'intervals' ? 'new pattern' : updates[f]}</span>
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
      <div style={{ marginTop: 12, fontSize: 11, color: 'var(--gray-400)', lineHeight: 1.5 }}>
        <strong>Keep existing</strong> — only fill exercises that have empty fields.<br />
        <strong>Apply to all</strong> — overwrite all conflicting exercises with the rule values.<br />
        <strong>Choose one by one</strong> — decide per exercise.
      </div>
    </Modal>
  );
}

// ── Interval plan editor ──────────────────────────────────────────────────────
function IntervalPlanEditor({ plan, onChange }) {
  const setOnce = (which, k, v) => onChange(p => ({ ...p, [which]: { ...p[which], [k]: v } }));
  const setStep = (id, k, v) => onChange(p => ({ ...p, steps: p.steps.map(st => st.id === id ? { ...st, [k]: v } : st) }));
  const addStep = () => onChange(p => ({ ...p, steps: [...p.steps, BLANK_STEP()] }));
  const delStep = id => onChange(p => ({ ...p, steps: p.steps.filter(st => st.id !== id) }));

  const fields = (val, set) => (
    <div className="ivp-fields">
      <label>Duration<input className="form-input" value={val.duration} placeholder="e.g. 5 min" onChange={e => set('duration', e.target.value)} /></label>
      <label>RPE<input className="form-input" type="number" min="1" max="10" value={val.rpe} placeholder="1-10" onChange={e => set('rpe', e.target.value)} /></label>
      <label>Speed<input className="form-input" value={val.speed} placeholder="e.g. 6 km/h" onChange={e => set('speed', e.target.value)} /></label>
      <label>Incline<input className="form-input" value={val.incline} placeholder="e.g. 2%" onChange={e => set('incline', e.target.value)} /></label>
    </div>
  );
  const once = (which, title) => (
    <div className={`ivp-box${plan[which].on ? ' on' : ''}`}>
      <label className="ivp-check">
        <input type="checkbox" checked={plan[which].on} onChange={e => setOnce(which, 'on', e.target.checked)} />
        {title}
      </label>
      {plan[which].on && fields(plan[which], (k, v) => setOnce(which, k, v))}
    </div>
  );
  const total = (plan.warmup.on ? 1 : 0) + plan.steps.length * Math.max(1, Number(plan.repeat) || 1) + (plan.cooldown.on ? 1 : 0);

  return (
    <div className="ivp">
      <div className="ivp-title">Intervals (optional)</div>
      {once('warmup', 'Warm-up at the start (once)')}

      <div className={`ivp-box${plan.steps.length ? ' on' : ''}`}>
        <div className="ivp-check" style={{ cursor: 'default' }}>Steps that repeat</div>
        {plan.steps.map((st, i) => (
          <div key={st.id} className="ivp-step">
            <div className="ivp-step-hd">
              <span>Step {i + 1}</span>
              <select className="form-input" value={st.intensity} onChange={e => setStep(st.id, 'intensity', e.target.value)}>
                {INTENSITY_OPTIONS.filter(o => o !== 'Warm-up' && o !== 'Cool-down').map(o => <option key={o} value={o}>{o}</option>)}
              </select>
              <button type="button" className="int-del-btn" aria-label={`Delete step ${i + 1}`} onClick={() => delStep(st.id)}>✕</button>
            </div>
            {fields(st, (k, v) => setStep(st.id, k, v))}
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-ghost" style={{ fontSize: 13 }} onClick={addStep}>+ Add step</button>
          {plan.steps.length > 0 && (
            <label className="ivp-repeat">Repeat
              <input className="form-input" type="number" min="1" max="20" value={plan.repeat}
                onChange={e => onChange(p => ({ ...p, repeat: Math.max(1, parseInt(e.target.value) || 1) }))} />
              times
            </label>
          )}
        </div>
      </div>

      {once('cooldown', 'Cool-down at the end (once)')}
      {total > 0 && <div className="ivp-total">{total} intervals in all</div>}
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
    setPlan(saved.intervalPlan
      ? { ...BLANK_PLAN(), ...saved.intervalPlan, steps: (saved.intervalPlan.steps || []).map(st => ({ ...st, id: uid() })) }
      : BLANK_PLAN());
  }, [level, bodyArea, weekType, exerciseId, dayKey, weekOffset, patient.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Strength values go to strength exercises and aerobic values to aerobic ones,
  // so the two "Rest" fields never overwrite each other.
  const strSplit = computeAffectedSplit(exercises.filter(e => e.type === 'resistance'), strRule,
    level, dayKey, bodyArea, weekOffset, weekType, exerciseId);
  const aerSplit = computeAffectedSplit(exercises.filter(e => e.type !== 'resistance'),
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
            <div style={{ margin: '12px 0 6px', fontSize: 11, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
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
            <div style={{ marginBottom: 6, fontSize: 11, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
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
          <div style={{ marginTop: 8, background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '8px 12px', fontSize: 12 }}>
            <div style={{ fontWeight: 700, color: '#166534', marginBottom: 4 }}>
              Will fill {totalPreview} exercise{totalPreview !== 1 ? 's' : ''}:
            </div>
            {preview.slice(0, 5).map(({ ex, fields }) => (
              <div key={ex.instance_id} style={{ color: '#15803d', marginBottom: 2 }}>
                • {ex.name} — <span style={{ fontStyle: 'italic' }}>{fields.map(f => f === 'intervals' ? 'interval pattern' : f).join(', ')}</span>
              </div>
            ))}
            {totalPreview > 5 && <div style={{ color: '#15803d' }}>…and {totalPreview - 5} more</div>}
          </div>
        )}

        {conflictCount > 0 && (
          <div style={{ marginTop: 8, background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8, padding: '8px 12px', fontSize: 12 }}>
            <div style={{ fontWeight: 700, color: '#991b1b', marginBottom: 2 }}>
              {conflictCount} exercise{conflictCount !== 1 ? 's already have' : ' already has'} other values
            </div>
            <div style={{ color: '#b91c1c' }}>After Apply you choose: replace them or keep them.</div>
          </div>
        )}

        {hasAnyField && totalPreview === 0 && conflictCount === 0 && (
          <div style={{ marginTop: 10, fontSize: 12, color: 'var(--gray-400)', fontStyle: 'italic' }}>
            All matching exercises already have values — nothing to fill.
          </div>
        )}

        <div style={{ marginTop: 12, fontSize: 11, color: 'var(--gray-400)', lineHeight: 1.5 }}>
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
