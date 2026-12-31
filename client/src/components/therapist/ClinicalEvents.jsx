import { useState, useEffect } from 'react';
import Icon from '../shared/Icon';
import api from '../../utils/api';
import { ConfirmModal } from '../shared/Modal';
import Loading from '../shared/Loading';

// Get today's date in local timezone (not UTC) to avoid off-by-one in UTC- timezones
const TODAY = new Intl.DateTimeFormat('en-CA').format(new Date());

// ── Date helpers (mirrors server-side logic for display accuracy) ─────────────
function addDateInterval(dateStr, value, unit) {
  const d = new Date(dateStr + 'T12:00:00Z');
  if (unit === 'days')  d.setUTCDate(d.getUTCDate() + value);
  else if (unit === 'weeks') d.setUTCDate(d.getUTCDate() + value * 7);
  else d.setUTCMonth(d.getUTCMonth() + value); // months — real calendar
  return d.toISOString().split('T')[0];
}

const CATEGORIES = [
  { value: 'scan',       label: 'Scan / Imaging' },
  { value: 'doctor',     label: 'Doctor Visit' },
  { value: 'treatment',  label: 'Treatment / Infusion' },
  { value: 'test',       label: 'Blood / Lab Test' },
  { value: 'follow_up',  label: 'Follow-up' },
  { value: 'other',      label: 'Other' },
];

const CATEGORY_ICONS = {
  scan: 'scan', doctor: 'stethoscope', treatment: 'syringe',
  test: 'flask', follow_up: 'plan', other: 'calendar',
};

const PRIORITY_META = {
  info:      { label: 'Info',      bg: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)', border: 'var(--c-cyan-line)' },
  caution:   { label: 'Caution',   bg: 'var(--c-amber-bg)', color: 'var(--c-amber-text)', border: 'var(--c-amber-line)' },
  important: { label: 'Important', bg: 'var(--c-red-bg)', color: 'var(--c-red-text)', border: 'var(--c-red-line)' },
};

const BLANK = {
  title: '',
  event_type: '',
  event_mode: 'one_time',
  exact_date: TODAY,
  event_time: '',
  recurrence_frequency_value: 1,
  recurrence_frequency_unit: 'weeks',
  start_date: TODAY,
  end_date: '',
  notes: '',
  category: 'other',
  priority: 'info',
  show_in_weekly_reminders: true,
  mark_exact_day_in_calendar: true,
  pre_reminder_enabled: false,
  pre_reminder_offset_value: 1,
  pre_reminder_offset_unit: 'days',
  same_day_reminder_enabled: false,
  post_reminder_enabled: false,
  post_reminder_offset_value: 1,
  post_reminder_offset_unit: 'weeks',
  send_push: true,          // new events go to the therapist's phone unless unticked
  notification_time: '08:00',
  is_active: true,
};

function fmtDate(str) {
  if (!str) return '—';
  // Use UTC noon to avoid timezone-based off-by-one when displaying YYYY-MM-DD strings
  return new Date(str + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function nextOccurrence(ev) {
  if (!ev.is_active) return null;
  if (ev.event_mode === 'one_time') return ev.exact_date || null;
  if (!ev.start_date) return null;

  const todayStr = new Intl.DateTimeFormat('en-CA').format(new Date());
  let cur    = ev.start_date;
  let safety = 0;
  // Advance until cur >= today
  while (cur < todayStr && safety++ < 10000) {
    const next = addDateInterval(cur, ev.recurrence_frequency_value, ev.recurrence_frequency_unit);
    if (next === cur) break;
    cur = next;
  }
  if (ev.end_date && cur > ev.end_date) return null;
  return cur;
}

function reminderSummary(ev) {
  const parts = [];
  if (ev.pre_reminder_enabled)      parts.push(`${ev.pre_reminder_offset_value} ${ev.pre_reminder_offset_unit} before`);
  if (ev.same_day_reminder_enabled) parts.push('same day');
  if (ev.post_reminder_enabled)     parts.push(`${ev.post_reminder_offset_value} ${ev.post_reminder_offset_unit} after`);
  return parts.length ? parts.join(' · ') : 'none';
}

// ── Event form ────────────────────────────────────────────────────────────────
function EventForm({ initial, onSave, onCancel }) {
  const [f, setF] = useState({ ...BLANK, ...initial });
  const [err, setErr] = useState('');
  const set = (k, v) => { setErr(''); setF(p => ({ ...p, [k]: v })); };

  function submit() {
    if (!f.title.trim()) return setErr('Please write the event title.');
    if (f.event_mode === 'one_time' && !f.exact_date)  return setErr('Please choose the date.');
    if (f.event_mode === 'recurring' && !f.start_date) return setErr('Please choose the start date.');
    onSave(f);
  }

  const row = (label, children) => (
    <div style={{ marginBottom: 10 }}>
      <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--gray-600)', display: 'block', marginBottom: 3 }}>{label}</label>
      {children}
    </div>
  );

  const check = (label, field) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer', marginBottom: 4 }}>
      <input type="checkbox" checked={!!f[field]} onChange={e => set(field, e.target.checked)} />
      {label}
    </label>
  );

  // One "Remind me" choice in place of three reminder checkboxes. It sets the same saved fields.
  const PRESETS = { '1d': [1, 'days'], '2d': [2, 'days'], '1w': [1, 'weeks'] };
  const remindValue = (() => {
    if (f.pre_reminder_enabled) {
      const hit = Object.entries(PRESETS).find(([, [v, u]]) => Number(f.pre_reminder_offset_value) === v && f.pre_reminder_offset_unit === u);
      return hit ? hit[0] : 'custom';
    }
    return f.same_day_reminder_enabled ? 'same' : 'none';
  })();
  function setRemind(v) {
    setErr('');
    setF(p => {
      if (v === 'custom') return p;
      if (v === 'none') return { ...p, pre_reminder_enabled: false, same_day_reminder_enabled: false };
      if (v === 'same') return { ...p, pre_reminder_enabled: false, same_day_reminder_enabled: true };
      const [val, unit] = PRESETS[v];
      return { ...p, pre_reminder_enabled: true, pre_reminder_offset_value: val, pre_reminder_offset_unit: unit, same_day_reminder_enabled: false };
    });
  }

  // "More options" opens by itself when this event already uses one of them
  const usesExtras = f.event_mode === 'recurring' || f.post_reminder_enabled || (f.priority || 'info') !== 'info'
    || (f.category || 'other') !== 'other' || !!f.event_type || !f.is_active || remindValue === 'custom'
    || (f.send_push && (f.notification_time || '08:00') !== '08:00') || !f.send_push;
  const [more, setMore] = useState(usesExtras);

  return (
    <div style={{ background: 'var(--c-surface-2)', border: '1px solid var(--gray-200)', borderRadius: 12, padding: 16, marginBottom: 14 }}>

      {row('Event *', <input className="form-input" value={f.title} onChange={e => set('title', e.target.value)} placeholder="e.g. PET-CT, Blood test, Oncology follow-up" />)}

      {f.event_mode === 'one_time' ? (
        <div style={{ display: 'flex', gap: 10 }}>
          <div style={{ flex: 1 }}>{row('Date *', <input className="form-input" type="date" value={f.exact_date} onChange={e => set('exact_date', e.target.value)} />)}</div>
          <div>{row('Time (optional)', <input className="form-input" type="time" value={f.event_time} onChange={e => set('event_time', e.target.value)} />)}</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div style={{ gridColumn: '1 / -1' }}>{row('Repeats every', (
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="form-input" type="number" min="1" value={f.recurrence_frequency_value} onChange={e => set('recurrence_frequency_value', +e.target.value)} style={{ width: 70 }} />
              <select className="form-input" value={f.recurrence_frequency_unit} onChange={e => set('recurrence_frequency_unit', e.target.value)} style={{ flex: 1 }}>
                <option value="days">days</option>
                <option value="weeks">weeks</option>
                <option value="months">months</option>
              </select>
            </div>
          ))}</div>
          <div>{row('Start date *', <input className="form-input" type="date" value={f.start_date} onChange={e => set('start_date', e.target.value)} />)}</div>
          <div>{row('End date (optional)', <input className="form-input" type="date" value={f.end_date || ''} onChange={e => set('end_date', e.target.value)} />)}</div>
        </div>
      )}

      {row('Remind me', (
        <select className="form-input" value={remindValue} onChange={e => setRemind(e.target.value)}>
          <option value="none">No reminder</option>
          <option value="same">On the day</option>
          <option value="1d">1 day before</option>
          <option value="2d">2 days before</option>
          <option value="1w">1 week before</option>
          {remindValue === 'custom' && <option value="custom">{f.pre_reminder_offset_value} {f.pre_reminder_offset_unit} before</option>}
        </select>
      ))}

      {row('Notes (optional)', (
        <textarea className="form-input" rows={2} value={f.notes} onChange={e => set('notes', e.target.value)} placeholder="e.g. Avoid intense training 24h before the scan" />
      ))}

      <button type="button" className="more-options-btn" aria-expanded={more} onClick={() => setMore(m => !m)}>
        {more ? '− Fewer options' : '+ More options'}
      </button>

      {more && (
        <div className="more-options">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>{row('Category', (
              <select className="form-input" value={f.category} onChange={e => set('category', e.target.value)}>
                {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            ))}</div>
            <div>{row('Priority', (
              <select className="form-input" value={f.priority} onChange={e => set('priority', e.target.value)}>
                <option value="info">Info</option>
                <option value="caution">Caution</option>
                <option value="important">Important</option>
              </select>
            ))}</div>
          </div>
          {row('Label (optional)', <input className="form-input" value={f.event_type} onChange={e => set('event_type', e.target.value)} placeholder="e.g. CT with contrast, CBC panel" />)}

          <div style={{ display: 'flex', gap: 16, marginBottom: 10 }}>
            {['one_time', 'recurring'].map(mode => (
              <label key={mode} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, cursor: 'pointer', fontWeight: f.event_mode === mode ? 700 : 400 }}>
                <input type="radio" name="event_mode" value={mode} checked={f.event_mode === mode} onChange={() => set('event_mode', mode)} />
                {mode === 'one_time' ? 'One-time' : 'Repeats'}
              </label>
            ))}
          </div>

          <div style={{ marginBottom: 8 }}>
            {check('Also remind me after the event', 'post_reminder_enabled')}
            {f.post_reminder_enabled && (
              <div style={{ display: 'flex', gap: 6, marginLeft: 22, marginBottom: 4 }}>
                <input className="form-input" type="number" min="1" value={f.post_reminder_offset_value} onChange={e => set('post_reminder_offset_value', +e.target.value)} style={{ width: 70 }} />
                <select className="form-input" value={f.post_reminder_offset_unit} onChange={e => set('post_reminder_offset_unit', e.target.value)}>
                  <option value="days">days</option>
                  <option value="weeks">weeks</option>
                </select>
                <span style={{ fontSize: 13, color: 'var(--gray-500)', alignSelf: 'center' }}>after</span>
              </div>
            )}
          </div>

          {check('Send to my phone', 'send_push')}
          {f.send_push && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 8px 22px' }}>
              <span style={{ fontSize: 13, color: 'var(--gray-600)' }}>at</span>
              <input className="form-input" type="time" value={f.notification_time || '08:00'} onChange={e => set('notification_time', e.target.value)} style={{ width: 120 }} />
              <span style={{ fontSize: 12, color: 'var(--gray-500)' }}>Israel time</span>
            </div>
          )}
          {check('Active', 'is_active')}
        </div>
      )}

      {err && <div className="form-error" role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" onClick={submit}>Save Event</button>
      </div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────
export default function ClinicalEvents({ patient }) {
  const [events,   setEvents]   = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [showAdd,  setShowAdd]  = useState(false);
  const [editing,  setEditing]  = useState(null);
  const [expanded, setExpanded] = useState(null);

  function load() {
    setLoading(true);
    api.get(`/events/${patient.id}`)
      .then(r => setEvents(r.data))
      .catch(console.error)
      .finally(() => setLoading(false));
  }

  useEffect(load, [patient.id]);

  async function saveEvent(form) {
    if (editing) {
      await api.put(`/events/${patient.id}/${editing}`, form);
      setEditing(null);
    } else {
      const res = await api.post(`/events/${patient.id}`, form);
      setExpanded(res.data.id);
      setShowAdd(false);
    }
    load();
  }

  const [confirmDelete, setConfirmDelete] = useState(null); // event id waiting for Delete in the app's own window

  async function deleteEvent(eid) {
    setConfirmDelete(null);
    await api.delete(`/events/${patient.id}/${eid}`);
    if (expanded === eid) setExpanded(null);
    load();
  }

  async function toggleActive(ev) {
    await api.put(`/events/${patient.id}/${ev.id}`, { ...ev, is_active: !ev.is_active });
    load();
  }

  if (loading) return <Loading variant="list" rows={2} label="Loading events" />;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Clinical Events</h3>
          <p style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 2 }}>{patient.name}</p>
        </div>
        {!showAdd && <button className="btn btn-primary" style={{ fontSize: 13 }} onClick={() => setShowAdd(true)}>+ Add Event</button>}
      </div>

      {showAdd && <EventForm onSave={saveEvent} onCancel={() => setShowAdd(false)} />}

      {events.length === 0 && !showAdd && (
        <div className="empty" style={{ padding: '32px 0' }}>
          <div className="empty-icon"><Icon name="calendar" size={36} /></div>
          <div className="empty-title">No events yet</div>
          <div>Scans, blood tests and other clinical events will show here.</div>
        </div>
      )}

      {events.map(ev => {
        const isExpanded = expanded === ev.id;
        const isEditing  = editing  === ev.id;
        const pm         = PRIORITY_META[ev.priority] || PRIORITY_META.info;
        const icon       = CATEGORY_ICONS[ev.category] || 'calendar';
        const next       = nextOccurrence(ev);

        return (
          <div key={ev.id} style={{ border: `1px solid ${pm.border}`, borderRadius: 12, marginBottom: 10, overflow: 'hidden', background: 'var(--c-card)' }}>

            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', cursor: 'pointer', background: isExpanded ? pm.bg : 'var(--c-card)' }}
              onClick={() => setExpanded(isExpanded ? null : ev.id)}>
              <Icon name={icon} size={20} style={{ color: 'var(--gray-600)' }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>{ev.title}</span>
                  {ev.event_type && <span style={{ fontSize: 11, background: 'var(--c-surface-2)', color: 'var(--gray-600)', borderRadius: 6, padding: '1px 7px' }}>{ev.event_type}</span>}
                  <span style={{ fontSize: 11, background: pm.bg, color: pm.color, border: `1px solid ${pm.border}`, borderRadius: 6, padding: '1px 7px', fontWeight: 600 }}>
                    {pm.label}
                  </span>
                  <span style={{ fontSize: 11, background: ev.is_active ? 'var(--c-lime-bg)' : 'var(--c-surface-2)', color: ev.is_active ? 'var(--c-lime-text)' : 'var(--gray-500)', borderRadius: 6, padding: '1px 7px', fontWeight: 600 }}>
                    {ev.is_active ? '● Active' : '○ Inactive'}
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--gray-400)' }}>
                    {ev.event_mode === 'one_time' ? 'One-time' : `Every ${ev.recurrence_frequency_value} ${ev.recurrence_frequency_unit}`}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 2 }}>
                  {ev.event_mode === 'one_time' ? fmtDate(ev.exact_date) : `Next: ${next ? fmtDate(next) : 'ended'}`}
                  {reminderSummary(ev) !== 'none' && ` · Reminders: ${reminderSummary(ev)}`}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button className="icon-btn" title={ev.is_active ? 'Deactivate' : 'Activate'}
                  onClick={e => { e.stopPropagation(); toggleActive(ev); }}><Icon name={ev.is_active ? 'pause' : 'play'} size={16} /></button>
                <button className="icon-btn" title="Edit"
                  onClick={e => { e.stopPropagation(); setEditing(ev.id); setExpanded(ev.id); }}><Icon name="edit" size={16} /></button>
                <button className="icon-btn" title="Delete"
                  onClick={e => { e.stopPropagation(); setConfirmDelete(ev.id); }}><Icon name="trash" size={16} /></button>
              </div>
              <span style={{ color: 'var(--gray-400)', fontSize: 12, transition: 'transform .2s', transform: isExpanded ? 'rotate(180deg)' : 'none' }}>▼</span>
            </div>

            {/* Body */}
            {isExpanded && (
              <div style={{ borderTop: `1px solid ${pm.border}`, padding: '12px 14px' }}>
                {isEditing ? (
                  <EventForm initial={ev} onSave={saveEvent} onCancel={() => setEditing(null)} />
                ) : (
                  <>
                    <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 13, marginBottom: ev.notes ? 10 : 0 }}>
                      {ev.event_mode === 'one_time' ? (
                        <>
                          <div><span style={{ color: 'var(--gray-400)' }}>Date:</span> {fmtDate(ev.exact_date)}{ev.event_time && ` at ${ev.event_time}`}</div>
                        </>
                      ) : (
                        <>
                          <div><span style={{ color: 'var(--gray-400)' }}>Start:</span> {fmtDate(ev.start_date)}</div>
                          {ev.end_date && <div><span style={{ color: 'var(--gray-400)' }}>End:</span> {fmtDate(ev.end_date)}</div>}
                          <div><span style={{ color: 'var(--gray-400)' }}>Freq:</span> every {ev.recurrence_frequency_value} {ev.recurrence_frequency_unit}</div>
                          <div><span style={{ color: 'var(--gray-400)' }}>Next:</span> {next ? fmtDate(next) : 'ended'}</div>
                        </>
                      )}
                    </div>

                    {/* Reminder summary */}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                      {ev.pre_reminder_enabled && (
                        <span style={{ fontSize: 12, background: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)', borderRadius: 6, padding: '2px 8px' }}>
                          Reminder {ev.pre_reminder_offset_value} {ev.pre_reminder_offset_unit} before
                        </span>
                      )}
                      {ev.same_day_reminder_enabled && (
                        <span style={{ fontSize: 12, background: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)', borderRadius: 6, padding: '2px 8px' }}>Same day</span>
                      )}
                      {ev.post_reminder_enabled && (
                        <span style={{ fontSize: 12, background: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)', borderRadius: 6, padding: '2px 8px' }}>
                          Reminder {ev.post_reminder_offset_value} {ev.post_reminder_offset_unit} after
                        </span>
                      )}
                      {ev.mark_exact_day_in_calendar && <span style={{ fontSize: 12, background: 'var(--c-lime-bg)', color: 'var(--c-lime-text)', borderRadius: 6, padding: '2px 8px' }}>Calendar</span>}
                      {ev.send_push      && <span style={{ fontSize: 12, background: 'var(--c-violet-bg)', color: 'var(--c-violet-text)', borderRadius: 6, padding: '2px 8px' }}>Phone</span>}
                    </div>

                    {ev.notes && (
                      <div style={{ marginTop: 10, fontSize: 13, color: 'var(--gray-600)', background: 'var(--c-surface-2)', borderRadius: 8, padding: '8px 10px', borderLeft: `3px solid ${pm.border}` }}>
                        {ev.notes}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}

      {confirmDelete && (
        <ConfirmModal
          message="Delete this clinical event?"
          onConfirm={() => deleteEvent(confirmDelete)}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}
