import { useState, useEffect } from 'react';
import Icon from '../shared/Icon';
import api from '../../utils/api';
import { ConfirmModal } from '../shared/Modal';
import Loading from '../shared/Loading';

const BLANK_TREATMENT = {
  name: '',
  treatment_type: '',
  frequency_value: 1,
  frequency_unit: 'weeks',
  start_date: new Date().toISOString().split('T')[0],
  last_treatment_date: '',
  notes: '',
  is_active: true,
  active_block_count: 0,
  break_count: 1,
  break_unit: 'weeks',
  duration_days: 1,
  pause_start_date: '',
  pause_end_date: '',
  display_mode: 'standard',
};

const DISPLAY_MODE_META = {
  standard: { label: 'Standard',  desc: 'Full marker on each treatment day',        badge: '◉', color: 'var(--c-lime-text)', bg: 'var(--c-lime-bg)' },
  subtle:   { label: 'Subtle',    desc: 'Soft minimal indicator, less visual noise', badge: '◎', color: 'var(--c-muted)', bg: 'var(--c-surface-2)' },
  hidden:   { label: 'Hidden',    desc: 'No daily markers in calendar or reports',   badge: '○', color: 'var(--c-muted)', bg: 'var(--c-surface-2)' },
};

const BLANK_RULE = {
  trigger_type: 'after',
  offset_value: 1,
  offset_unit: 'weeks',
  message: '',
  repeat_each_cycle: true,
  is_active: true,
};

const TRIGGER_LABELS = {
  before:      'before treatment',
  on:          'on treatment day',
  after:       'after treatment',
  during_week: 'during treatment week',
};

function triggerDesc(rule) {
  if (rule.trigger_type === 'on')          return 'On treatment day';
  if (rule.trigger_type === 'during_week') return 'During treatment week';
  const dir = rule.trigger_type === 'before' ? 'before' : 'after';
  return `${rule.offset_value} ${rule.offset_unit} ${dir} treatment`;
}

function addDaysClient(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().split('T')[0];
}

function addPeriodClient(dateStr, value, unit) {
  const n = Number(value);
  const d = new Date(dateStr + 'T12:00:00Z');
  if      (unit === 'days')  d.setUTCDate(d.getUTCDate()   + n);
  else if (unit === 'weeks') d.setUTCDate(d.getUTCDate()   + n * 7);
  else                       d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().split('T')[0];
}

function nextCycleDate(t) {
  if (!t.start_date) return null;
  const todayStr   = new Date().toISOString().split('T')[0];
  const limitStr   = addDaysClient(todayStr, 365 * 5);
  const fv         = Number(t.frequency_value) || 1;
  const aBlock     = Number(t.active_block_count) || 0;
  const bCount     = Number(t.break_count)        || 0;
  const hasBreak   = aBlock > 0 && bCount > 0;
  const pauseStart = t.pause_start_date || null;
  const pauseEnd   = t.pause_end_date   || null;

  // Returns true if date is inside the pause window.
  function inPause(d) {
    if (!pauseStart) return false;
    if (d < pauseStart) return false;
    if (pauseEnd && d > pauseEnd) return false;
    return true;
  }

  if (!hasBreak) {
    const startMs = new Date(t.start_date + 'T12:00:00Z').getTime();
    const freqMs  = t.frequency_unit === 'days'
      ? fv * 86400000
      : t.frequency_unit === 'weeks'
        ? fv * 7 * 86400000
        : fv * 30 * 86400000;
    const now = Date.now();
    // Find first cycle index on or after today
    let idx = startMs >= now ? 0 : Math.ceil((now - startMs) / freqMs);
    for (let i = 0; i < 10000; i++) {
      const candidate = new Date(startMs + (idx + i) * freqMs).toISOString().split('T')[0];
      if (candidate > limitStr) return null;
      if (!inPause(candidate)) return candidate;
    }
    return null;
  }

  // Break pattern: iterate occurrences until we find one >= today that is not paused
  if (t.frequency_unit !== 'months' && t.break_unit !== 'months') {
    const periodDays      = t.frequency_unit === 'weeks' ? fv * 7 : fv;
    const breakDays       = (t.break_unit || 'weeks') === 'weeks' ? bCount * 7 : bCount;
    const superPeriodDays = aBlock * periodDays + breakDays;
    for (let n = 0; n < 10000; n++) {
      const sp        = Math.floor(n / aBlock);
      const pos       = n % aBlock;
      const cycleDate = addDaysClient(t.start_date, sp * superPeriodDays + pos * periodDays);
      if (cycleDate > limitStr) return null;
      if (cycleDate >= todayStr && !inPause(cycleDate)) return cycleDate;
    }
    return null;
  }

  // Months frequency or months break — iterate blocks
  let blockStart = t.start_date;
  for (let safety = 0; safety < 1000; safety++) {
    for (let pos = 0; pos < aBlock; pos++) {
      const cycleDate = t.frequency_unit === 'months'
        ? (pos === 0 ? blockStart : addPeriodClient(blockStart, fv * pos, 'months'))
        : addDaysClient(blockStart, pos * (t.frequency_unit === 'weeks' ? fv * 7 : fv));
      if (cycleDate > limitStr) return null;
      if (cycleDate >= todayStr && !inPause(cycleDate)) return cycleDate;
    }
    const blockEnd = t.frequency_unit === 'months'
      ? addPeriodClient(blockStart, fv * aBlock, 'months')
      : addDaysClient(blockStart, aBlock * (t.frequency_unit === 'weeks' ? fv * 7 : fv));
    blockStart = addPeriodClient(blockEnd, bCount, t.break_unit || 'weeks');
    if (blockStart > limitStr) return null;
  }
  return null;
}

function fmtDate(str) {
  if (!str) return '—';
  return new Date(str).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ── Small inline form for add/edit treatment ──────────────────────────────────
// Main fields only; the rest sits under "More options".
const REMIND_PRESETS = {
  none:   null,
  on:     { trigger_type: 'on',     offset_value: 0, offset_unit: 'days' },
  b1d:    { trigger_type: 'before', offset_value: 1, offset_unit: 'days' },
  b2d:    { trigger_type: 'before', offset_value: 2, offset_unit: 'days' },
  a1d:    { trigger_type: 'after',  offset_value: 1, offset_unit: 'days' },
  a2d:    { trigger_type: 'after',  offset_value: 2, offset_unit: 'days' },
  a1w:    { trigger_type: 'after',  offset_value: 1, offset_unit: 'weeks' },
};
const REMIND_LABELS = { none: 'No reminder', on: 'On the treatment day', b1d: '1 day before', b2d: '2 days before', a1d: '1 day after', a2d: '2 days after', a1w: '1 week after' };

function TreatmentForm({ initial, onSave, onCancel }) {
  const [form, setForm] = useState({ ...BLANK_TREATMENT, ...initial });
  const [err, setErr] = useState('');
  const [remind, setRemind] = useState('none');      // new treatments only; existing ones edit their reminders below
  const [remindMsg, setRemindMsg] = useState('');
  function set(k, v) { setErr(''); setForm(f => ({ ...f, [k]: v })); }
  const hasBreak = Number(form.active_block_count) > 0;
  const usesExtras = !!form.treatment_type || !!form.last_treatment_date || !form.is_active
    || (form.display_mode || 'standard') !== 'standard' || hasBreak || !!form.pause_start_date;
  const [more, setMore] = useState(usesExtras);

  function submit() {
    if (!form.name.trim()) return setErr('Please write the treatment name.');
    if (!form.start_date)  return setErr('Please choose the start date.');
    if (hasBreak && !(Number(form.break_count) > 0)) return setErr('The break must be at least 1.');
    if (remind !== 'none' && !remindMsg.trim()) return setErr('Please write what the reminder should say.');
    const reminder = remind !== 'none'
      ? { ...REMIND_PRESETS[remind], message: remindMsg.trim(), repeat_each_cycle: true, is_active: true }
      : null;
    onSave({
      ...form,
      active_block_count: hasBreak ? Number(form.active_block_count) : 0,
      break_count:        hasBreak ? Number(form.break_count)        : 1,
    }, reminder);
  }

  const lbl = text => <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--gray-600)', display: 'block', marginBottom: 3 }}>{text}</label>;

  return (
    <div style={{ background: 'var(--c-surface-2)', border: '1px solid var(--gray-200)', borderRadius: 12, padding: 16, marginBottom: 14 }}>
      <div style={{ marginBottom: 10 }}>
        {lbl('Treatment *')}
        <input className="form-input" value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Chemotherapy" />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
        <div>
          {lbl('Start date *')}
          <input className="form-input" type="date" value={form.start_date} onChange={e => set('start_date', e.target.value)} />
        </div>
        <div>
          {lbl('Every')}
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="form-input" type="number" min="1" value={form.frequency_value} onChange={e => set('frequency_value', +e.target.value)} style={{ width: 70 }} />
            <select className="form-input" value={form.frequency_unit} onChange={e => set('frequency_unit', e.target.value)} style={{ flex: 1 }}>
              <option value="days">days</option>
              <option value="weeks">weeks</option>
              <option value="months">months</option>
            </select>
          </div>
        </div>
        <div>
          {lbl('Lasts (days)')}
          <input className="form-input" type="number" min="1" max="365"
            value={form.duration_days || 1}
            onChange={e => set('duration_days', Math.max(1, +e.target.value))}
            style={{ width: 90 }}
          />
        </div>
      </div>

      {!initial && (
        <div style={{ marginBottom: 10 }}>
          {lbl('Remind me')}
          <select className="form-input" value={remind} onChange={e => { setErr(''); setRemind(e.target.value); }}>
            {Object.entries(REMIND_LABELS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
          {remind !== 'none' && (
            <textarea className="form-input" rows={2} style={{ marginTop: 6 }} value={remindMsg}
              onChange={e => { setErr(''); setRemindMsg(e.target.value); }}
              placeholder="What to remind, e.g. Reduce intensity, ask about fatigue" />
          )}
          {remind !== 'none' && <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 4 }}>Repeats with every treatment.</div>}
        </div>
      )}

      <div style={{ marginBottom: 10 }}>
        {lbl('Notes (optional)')}
        <textarea className="form-input" rows={2} value={form.notes} onChange={e => set('notes', e.target.value)} placeholder="Any clinical notes..." />
      </div>

      <button type="button" className="more-options-btn" aria-expanded={more} onClick={() => setMore(m => !m)}>
        {more ? '− Fewer options' : '+ More options'}
      </button>

      {more && (
        <div className="more-options">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              {lbl('Type (optional)')}
              <input className="form-input" value={form.treatment_type} onChange={e => set('treatment_type', e.target.value)} placeholder="e.g. IV infusion" />
            </div>
            <div>
              {lbl('Last treatment date')}
              <input className="form-input" type="date" value={form.last_treatment_date || ''} onChange={e => set('last_treatment_date', e.target.value)} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              {lbl('How it shows in the calendar')}
              <select className="form-input" value={form.display_mode || 'standard'} onChange={e => set('display_mode', e.target.value)}>
                <option value="standard">Full mark</option>
                <option value="subtle">Small mark</option>
                <option value="hidden">No mark</option>
              </select>
            </div>
          </div>

          <div style={{ marginBottom: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={hasBreak} onChange={e => set('active_block_count', e.target.checked ? 3 : 0)} />
              Break after a number of treatments
            </label>
            {hasBreak && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, color: 'var(--gray-600)' }}>After</span>
                <input className="form-input" type="number" min="1" value={form.active_block_count} onChange={e => set('active_block_count', +e.target.value)} style={{ width: 70 }} />
                <span style={{ fontSize: 13, color: 'var(--gray-600)' }}>treatments, break for</span>
                <input className="form-input" type="number" min="1" value={form.break_count} onChange={e => set('break_count', +e.target.value)} style={{ width: 70 }} />
                <select className="form-input" value={form.break_unit} onChange={e => set('break_unit', e.target.value)} style={{ width: 'auto' }}>
                  <option value="days">days</option>
                  <option value="weeks">weeks</option>
                  <option value="months">months</option>
                </select>
              </div>
            )}
          </div>

          <div style={{ marginBottom: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
              <input type="checkbox" checked={!!form.pause_start_date}
                onChange={e => {
                  if (e.target.checked) set('pause_start_date', new Date().toISOString().split('T')[0]);
                  else { set('pause_start_date', ''); set('pause_end_date', ''); }
                }} />
              On hold
            </label>
            {form.pause_start_date && (
              <div style={{ display: 'flex', gap: 10, marginTop: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <div>
                  {lbl('From *')}
                  <input className="form-input" type="date" value={form.pause_start_date} onChange={e => set('pause_start_date', e.target.value)} />
                </div>
                <div>
                  {lbl('Until (optional)')}
                  <input className="form-input" type="date" value={form.pause_end_date || ''} onChange={e => set('pause_end_date', e.target.value)} />
                </div>
              </div>
            )}
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
            <input type="checkbox" checked={form.is_active} onChange={e => set('is_active', e.target.checked)} />
            Active
          </label>
        </div>
      )}

      {err && <div className="form-error" role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" onClick={submit}>Save Treatment</button>
      </div>
    </div>
  );
}

// ── Inline form for add/edit a reminder rule ──────────────────────────────────
function RuleForm({ initial, onSave, onCancel }) {
  const [form, setForm] = useState({ ...BLANK_RULE, ...initial });
  const [err, setErr] = useState('');
  function set(k, v) { setErr(''); setForm(f => ({ ...f, [k]: v })); }
  const needsOffset = form.trigger_type !== 'on' && form.trigger_type !== 'during_week';
  function submit() {
    if (!form.message.trim()) return setErr('Please write the reminder message.');
    onSave(form);
  }
  return (
    <div style={{ background: 'var(--c-amber-bg)', border: '1px solid var(--c-amber-line)', borderRadius: 10, padding: 12, marginBottom: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8, alignItems: 'flex-end' }}>
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--gray-600)', display: 'block', marginBottom: 2 }}>Timing</label>
          <select className="form-input" value={form.trigger_type} onChange={e => set('trigger_type', e.target.value)} style={{ fontSize: 13 }}>
            <option value="before">Before treatment</option>
            <option value="on">On treatment day</option>
            <option value="after">After treatment</option>
            {form.trigger_type === 'during_week' && <option value="during_week">During treatment week</option>}
          </select>
        </div>
        {needsOffset && (
          <>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--gray-600)', display: 'block', marginBottom: 2 }}>Amount</label>
              <input className="form-input" type="number" min="1" value={form.offset_value} onChange={e => set('offset_value', +e.target.value)} style={{ width: 60, fontSize: 13 }} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--gray-600)', display: 'block', marginBottom: 2 }}>Unit</label>
              <select className="form-input" value={form.offset_unit} onChange={e => set('offset_unit', e.target.value)} style={{ fontSize: 13 }}>
                <option value="days">days</option>
                <option value="weeks">weeks</option>
              </select>
            </div>
          </>
        )}
      </div>
      <div style={{ marginBottom: 8 }}>
        <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--gray-600)', display: 'block', marginBottom: 2 }}>Reminder Message *</label>
        <textarea className="form-input" rows={2} value={form.message} onChange={e => set('message', e.target.value)}
          placeholder="e.g. Reduce back exercises and avoid long sessions" />
      </div>
      {err && <div className="form-error" role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost" style={{ fontSize: 12 }} onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" style={{ fontSize: 12 }} onClick={submit}>Save Rule</button>
      </div>
    </div>
  );
}

// ── Main TreatmentSchedule component ─────────────────────────────────────────
export default function TreatmentSchedule({ patient }) {
  const [treatments,  setTreatments]  = useState([]);
  const [loading,     setLoading]     = useState(true);
  const [showAdd,     setShowAdd]     = useState(false);
  const [editing,     setEditing]     = useState(null);   // treatment id
  const [expanded,    setExpanded]    = useState(null);   // treatment id
  const [addRuleFor,  setAddRuleFor]  = useState(null);   // treatment id
  const [editingRule, setEditingRule] = useState(null);   // { tid, rule }

  function load() {
    setLoading(true);
    api.get(`/treatments/${patient.id}`)
      .then(r => setTreatments(r.data))
      .catch(console.error)
      .finally(() => setLoading(false));
  }

  useEffect(load, [patient.id]);

  async function saveTreatment(form, reminder) {
    if (editing) {
      await api.put(`/treatments/${patient.id}/${editing}`, form);
      setEditing(null);
    } else {
      const res = await api.post(`/treatments/${patient.id}`, form);
      if (reminder && res.data?.id) await api.post(`/treatments/${patient.id}/${res.data.id}/rules`, reminder);
      setExpanded(res.data.id);
      setShowAdd(false);
    }
    load();
  }

  const [confirmDelete, setConfirmDelete] = useState(null); // { kind: 'treatment'|'rule', tid, rid }

  async function deleteTreatment(tid) {
    setConfirmDelete(null);
    await api.delete(`/treatments/${patient.id}/${tid}`);
    if (expanded === tid) setExpanded(null);
    load();
  }

  async function toggleActive(t) {
    await api.put(`/treatments/${patient.id}/${t.id}`, { ...t, is_active: !t.is_active });
    load();
  }

  async function saveRule(form) {
    if (editingRule) {
      await api.put(`/treatments/${patient.id}/${editingRule.tid}/rules/${editingRule.rule.id}`, form);
      setEditingRule(null);
    } else {
      await api.post(`/treatments/${patient.id}/${addRuleFor}/rules`, form);
      setAddRuleFor(null);
    }
    load();
  }

  async function deleteRule(tid, rid) {
    setConfirmDelete(null);
    await api.delete(`/treatments/${patient.id}/${tid}/rules/${rid}`);
    load();
  }

  async function toggleRuleActive(tid, rule) {
    await api.put(`/treatments/${patient.id}/${tid}/rules/${rule.id}`, { ...rule, is_active: !rule.is_active });
    load();
  }

  if (loading) return <Loading variant="list" rows={2} label="Loading treatments" />;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Treatment Schedule</h3>
          <p style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 2 }}>{patient.name}</p>
        </div>
        {!showAdd && <button className="btn btn-primary" style={{ fontSize: 13 }} onClick={() => setShowAdd(true)}>+ Add Treatment</button>}
      </div>

      {showAdd && (
        <TreatmentForm onSave={saveTreatment} onCancel={() => setShowAdd(false)} />
      )}

      {treatments.length === 0 && !showAdd && (
        <div className="empty" style={{ padding: '32px 0' }}>
          <div className="empty-icon"><Icon name="pill" size={36} /></div>
          <div className="empty-title">No treatments yet</div>
          <div>Add a treatment cycle to see it here.</div>
        </div>
      )}

      {treatments.map(t => {
        const isExpanded = expanded === t.id;
        const isEditing  = editing === t.id;
        const nextDate   = nextCycleDate(t);
        const todayStr   = new Date().toISOString().split('T')[0];
        const isPaused   = t.is_active && t.pause_start_date &&
          (!t.pause_end_date || t.pause_end_date >= todayStr);

        return (
          <div key={t.id} style={{ border: '1px solid var(--gray-200)', borderRadius: 12, marginBottom: 10, overflow: 'hidden', background: 'var(--c-card)' }}>
            {/* Treatment header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', cursor: 'pointer' }}
              onClick={() => setExpanded(isExpanded ? null : t.id)}>
              <Icon name="pill" size={20} style={{ color: 'var(--gray-600)' }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>{t.name}</span>
                  {t.treatment_type && (
                    <span style={{ fontSize: 12, background: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)', borderRadius: 6, padding: '1px 7px', fontWeight: 600 }}>{t.treatment_type}</span>
                  )}
                  {isPaused ? (
                    <span style={{ fontSize: 12, background: 'var(--c-amber-bg)', color: 'var(--c-amber-text)', borderRadius: 6, padding: '1px 7px', fontWeight: 600 }}>
                      Paused
                    </span>
                  ) : t.is_active ? (
                    <span style={{ fontSize: 12, background: 'var(--c-lime-bg)', color: 'var(--c-lime-text)', borderRadius: 6, padding: '1px 7px', fontWeight: 600 }}>
                      ● Active
                    </span>
                  ) : (
                    <span style={{ fontSize: 12, background: 'var(--c-surface-2)', color: 'var(--gray-500)', borderRadius: 6, padding: '1px 7px', fontWeight: 600 }}>
                      ○ Inactive
                    </span>
                  )}
                  {t.display_mode && t.display_mode !== 'standard' && (
                    <span style={{ fontSize: 12, background: DISPLAY_MODE_META[t.display_mode]?.bg, color: DISPLAY_MODE_META[t.display_mode]?.color, borderRadius: 6, padding: '1px 7px', fontWeight: 600 }}>
                      {DISPLAY_MODE_META[t.display_mode]?.badge} {DISPLAY_MODE_META[t.display_mode]?.label}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 2 }}>
                  Every {t.frequency_value} {t.frequency_unit}
                  {Number(t.active_block_count) > 0 && ` · ${t.active_block_count} on / ${t.break_count} ${t.break_unit} off`}
                  {Number(t.duration_days) > 1 && ` · ${t.duration_days}-day duration`}
                  {' · '}Next: {fmtDate(nextDate)}
                  {t.rules?.length > 0 && ` · ${t.rules.length} reminder rule${t.rules.length > 1 ? 's' : ''}`}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button className="icon-btn" title={t.is_active ? 'Deactivate' : 'Activate'}
                  onClick={e => { e.stopPropagation(); toggleActive(t); }}>
                  <Icon name={t.is_active ? 'pause' : 'play'} size={16} />
                </button>
                <button className="icon-btn" title="Edit"
                  onClick={e => { e.stopPropagation(); setEditing(t.id); setExpanded(t.id); }}><Icon name="edit" size={16} /></button>
                <button className="icon-btn" title="Delete"
                  onClick={e => { e.stopPropagation(); setConfirmDelete({ kind: 'treatment', tid: t.id }); }}><Icon name="trash" size={16} /></button>
              </div>
              <span style={{ color: 'var(--gray-400)', fontSize: 12, transition: 'transform .2s', transform: isExpanded ? 'rotate(180deg)' : 'none' }}>▼</span>
            </div>

            {/* Expanded body */}
            {isExpanded && (
              <div style={{ borderTop: '1px solid var(--gray-100)', padding: '12px 14px' }}>

                {/* Edit form */}
                {isEditing && (
                  <TreatmentForm initial={t} onSave={saveTreatment} onCancel={() => setEditing(null)} />
                )}

                {!isEditing && (
                  <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 14, fontSize: 13 }}>
                    <div><span style={{ color: 'var(--gray-400)' }}>Start:</span> {fmtDate(t.start_date)}</div>
                    {t.last_treatment_date && <div><span style={{ color: 'var(--gray-400)' }}>Last:</span> {fmtDate(t.last_treatment_date)}</div>}
                    <div><span style={{ color: 'var(--gray-400)' }}>Next expected:</span> {fmtDate(nextDate)}</div>
                    {Number(t.duration_days) > 1 && (
                      <div><span style={{ color: 'var(--gray-400)' }}>Duration:</span> {t.duration_days} days per cycle</div>
                    )}
                    {t.pause_start_date && (
                      <div style={{ width: '100%', background: 'var(--c-amber-bg)', border: '1px solid var(--c-amber-line)', borderRadius: 6, padding: '4px 10px', color: 'var(--c-amber-text)' }}>
                        Paused {fmtDate(t.pause_start_date)}
                        {t.pause_end_date ? ` → resumes ${fmtDate(t.pause_end_date)}` : ' (indefinite)'}
                      </div>
                    )}
                    {t.notes && <div style={{ width: '100%', color: 'var(--gray-500)' }}>{t.notes}</div>}
                  </div>
                )}

                {/* Reminder rules */}
                <div style={{ marginTop: isEditing ? 12 : 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--gray-700)' }}>Reminder Rules</span>
                    {addRuleFor !== t.id && (
                      <button className="btn" style={{ fontSize: 12, padding: '4px 12px', background: 'var(--c-amber-bg)', color: 'var(--c-amber-text)', border: '1px solid var(--c-amber-line)' }}
                        onClick={() => { setAddRuleFor(t.id); setEditingRule(null); }}>
                        + Add Rule
                      </button>
                    )}
                  </div>

                  {addRuleFor === t.id && (
                    <RuleForm onSave={saveRule} onCancel={() => setAddRuleFor(null)} />
                  )}

                  {t.rules?.length === 0 && addRuleFor !== t.id && (
                    <p style={{ fontSize: 12, color: 'var(--gray-400)', fontStyle: 'italic' }}>No reminder rules yet.</p>
                  )}

                  {t.rules?.map(rule => (
                    <div key={rule.id}>
                      {editingRule?.rule.id === rule.id ? (
                        <RuleForm initial={rule} onSave={saveRule} onCancel={() => setEditingRule(null)} />
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, background: rule.is_active ? 'var(--c-lime-bg)' : 'var(--c-surface-2)', border: `1px solid ${rule.is_active ? 'var(--c-lime-line)' : 'var(--gray-200)'}`, borderRadius: 8, padding: '8px 12px', marginBottom: 6 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--c-lime-text)', marginBottom: 2 }}>
                              {triggerDesc(rule)}
                            </div>
                            <div style={{ fontSize: 13, color: 'var(--gray-700)' }}>{rule.message}</div>
                            <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 2 }}>
                              {rule.repeat_each_cycle ? 'Repeats every cycle' : 'One-time'}
                              {!rule.is_active && ' · Inactive'}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 3, flexShrink: 0 }}>
                            <button className="icon-btn" style={{ fontSize: 13 }} title={rule.is_active ? 'Deactivate' : 'Activate'}
                              onClick={() => toggleRuleActive(t.id, rule)}><Icon name={rule.is_active ? 'pause' : 'play'} size={16} /></button>
                            <button className="icon-btn" style={{ fontSize: 13 }} title="Edit"
                              onClick={() => { setEditingRule({ tid: t.id, rule }); setAddRuleFor(null); }}><Icon name="edit" size={15} /></button>
                            <button className="icon-btn" style={{ fontSize: 13 }} title="Delete"
                              onClick={() => setConfirmDelete({ kind: 'rule', tid: t.id, rid: rule.id })}><Icon name="trash" size={15} /></button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {confirmDelete && (
        <ConfirmModal
          message={confirmDelete.kind === 'treatment' ? 'Delete this treatment and all its reminders?' : 'Delete this reminder?'}
          onConfirm={() => confirmDelete.kind === 'treatment' ? deleteTreatment(confirmDelete.tid) : deleteRule(confirmDelete.tid, confirmDelete.rid)}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}
