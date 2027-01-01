import { useState, useEffect, useMemo } from 'react';
import api from '../../utils/api';
import Loading from '../shared/Loading';
import Icon from '../shared/Icon';

// Insights: how patients train and use the app, per week, month or year.
// Read only: built from reports, plans and the app's usage records.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const KIND_STYLE = {
  workout: { bg: 'var(--c-lime-bg)', color: 'var(--c-lime-text)', label: 'Trained' },
  flagged: { bg: 'var(--c-amber-bg)', color: 'var(--c-amber-text)', label: 'Trained, high report' },
  checkin: { bg: 'var(--c-cyan-bg)', color: 'var(--c-cyan-text)', label: 'Check-in only' },
  missed:  { bg: 'var(--c-red-bg)', color: 'var(--c-red-text)', label: 'Planned, not reported' },
  opened:  { bg: 'var(--c-surface-2)', color: 'var(--c-text-2)', label: 'Opened app only' },
};

const FLAG_LABEL = {
  high_pain: 'High pain', high_fatigue: 'High fatigue', low_wellbeing: 'Low wellbeing', high_effort: 'High effort',
  not_feeling_well: 'Not feeling well',
};

const HOW_LABEL = { installed: 'icon', browser: 'browser', push: 'notification', back: 'back to app' };

function pad(n) { return String(n).padStart(2, '0'); }
function iso(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function parseIso(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function fmtShort(s) { const d = parseIso(s); return `${WD[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; }

function rangeOf(period, offset) {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  if (period === 'week') {
    const start = new Date(now);
    start.setDate(start.getDate() - start.getDay() + offset * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    return { start, end, label: `${start.getDate()} ${MONTHS[start.getMonth()]} – ${end.getDate()} ${MONTHS[end.getMonth()]} ${end.getFullYear()}` };
  }
  if (period === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    return { start, end, label: `${MONTHS[start.getMonth()]} ${start.getFullYear()}` };
  }
  const start = new Date(now.getFullYear() + offset, 0, 1);
  const end = new Date(start.getFullYear(), 11, 31);
  return { start, end, label: String(start.getFullYear()) };
}

function dayKind(d) {
  if (d.kind === 'workout') return d.flags?.length ? 'flagged' : 'workout';
  if (d.kind === 'checkin') return d.flags?.length ? 'flagged' : 'checkin';
  if (d.kind === 'missed') return 'missed';
  if (d.opens) return 'opened';
  return null;
}

function pct(a, b) { return b ? Math.round((a / b) * 100) : null; }

function Tile({ label, value, sub }) {
  return (
    <div style={{ background: 'var(--gray-50)', borderRadius: 10, padding: '12px 14px', minWidth: 0 }}>
      <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function Legend() {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, color: 'var(--gray-500)', margin: '8px 0 0' }}>
      {Object.entries(KIND_STYLE).map(([k, s]) => (
        <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: s.bg, border: `1px solid color-mix(in srgb, ${s.color} 20%, transparent)` }} />{s.label}
        </span>
      ))}
    </div>
  );
}

// Simple bar chart: one bar pair (workouts, opens) per bucket.
function ActivityChart({ buckets }) {
  const max = Math.max(1, ...buckets.map(b => Math.max(b.workouts, b.opens)));
  return (
    <div>
      <div style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--gray-500)', marginBottom: 6 }}>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: 'var(--c-lime)', marginRight: 4 }} />Workouts</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: 'var(--c-cyan-line)', marginRight: 4 }} />App opens</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 110 }} role="img"
        aria-label={`Workouts and app opens: ${buckets.map(b => `${b.label} ${b.workouts} workouts, ${b.opens} opens`).join('; ')}`}>
        {buckets.map(b => (
          <div key={b.key} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}
            title={`${b.label}: ${b.workouts} workouts, ${b.opens} opens`}>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 90, width: '100%', justifyContent: 'center' }}>
              <div style={{ width: '40%', maxWidth: 12, height: `${(b.workouts / max) * 100}%`, minHeight: b.workouts ? 3 : 0, background: 'var(--c-lime)', borderRadius: '3px 3px 0 0' }} />
              <div style={{ width: '40%', maxWidth: 12, height: `${(b.opens / max) * 100}%`, minHeight: b.opens ? 3 : 0, background: 'var(--c-cyan-line)', borderRadius: '3px 3px 0 0' }} />
            </div>
            <div style={{ fontSize: 12, color: 'var(--gray-400)', whiteSpace: 'nowrap' }}>{b.short}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function bucketsFor(period, range, patients) {
  const buckets = [];
  if (period === 'year') {
    for (let m = 0; m < 12; m++) buckets.push({ key: m, label: MONTHS[m], short: MONTHS[m][0], workouts: 0, opens: 0 });
  } else {
    for (let d = new Date(range.start); d <= range.end; d.setDate(d.getDate() + 1)) {
      const k = iso(d);
      buckets.push({ key: k, label: fmtShort(k), short: period === 'week' ? WD[d.getDay()] : (d.getDate() % 5 === 1 ? String(d.getDate()) : ''), workouts: 0, opens: 0 });
    }
  }
  const byKey = Object.fromEntries(buckets.map(b => [b.key, b]));
  patients.forEach(p => (p.days || []).forEach(d => {
    const b = byKey[period === 'year' ? parseIso(d.date).getMonth() : d.date];
    if (!b) return;
    if (d.kind === 'workout') b.workouts += 1;
    b.opens += d.opens || 0;
  }));
  return buckets;
}

// Day grid for a week or month (Sun–Sat columns); month rows for a year.
function PatientCalendar({ period, range, days }) {
  const byDate = Object.fromEntries((days || []).map(d => [d.date, d]));
  if (period === 'year') {
    const months = MONTHS.map((m, i) => ({ m, i, workouts: 0, missed: 0, flagged: 0, opens: 0 }));
    (days || []).forEach(d => {
      const r = months[parseIso(d.date).getMonth()];
      if (d.kind === 'workout') r.workouts += 1;
      if (d.kind === 'missed') r.missed += 1;
      if (d.flags?.length) r.flagged += 1;
      r.opens += d.opens || 0;
    });
    return (
      <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
        <thead><tr style={{ color: 'var(--gray-400)', textAlign: 'left' }}>
          <th style={{ padding: '4px 6px', fontWeight: 500 }}>Month</th><th style={{ fontWeight: 500 }}>Trained</th><th style={{ fontWeight: 500 }}>Missed</th><th style={{ fontWeight: 500 }}>High reports</th><th style={{ fontWeight: 500 }}>Opens</th>
        </tr></thead>
        <tbody>{months.map(r => (
          <tr key={r.m} style={{ borderTop: '1px solid var(--gray-100)' }}>
            <td style={{ padding: '4px 6px' }}>{r.m}</td><td>{r.workouts || '–'}</td><td>{r.missed || '–'}</td><td>{r.flagged || '–'}</td><td>{r.opens || '–'}</td>
          </tr>))}</tbody>
      </table>
    );
  }
  const cells = [];
  for (let i = 0; i < range.start.getDay(); i++) cells.push(null);
  for (let d = new Date(range.start); d <= range.end; d.setDate(d.getDate() + 1)) cells.push(iso(d));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
      {WD.map(w => <div key={w} style={{ fontSize: 12, color: 'var(--gray-400)', textAlign: 'center' }}>{w}</div>)}
      {cells.map((k, i) => {
        if (!k) return <div key={`e${i}`} />;
        const d = byDate[k];
        const kind = d ? dayKind(d) : null;
        const st = kind ? KIND_STYLE[kind] : null;
        const tip = d ? [
          fmtShort(k),
          st?.label,
          d.pain != null ? `pain ${d.pain}, fatigue ${d.fatigue}, wellbeing ${d.wellbeing}` : null,
          d.opens ? `${d.opens} opens` : null,
        ].filter(Boolean).join(' · ') : fmtShort(k);
        return (
          <div key={k} title={tip} style={{
            height: 34, borderRadius: 6, background: st ? st.bg : 'var(--gray-50)', color: st ? st.color : 'var(--gray-400)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontSize: 12, position: 'relative',
          }}>
            <span style={{ fontWeight: 600 }}>{parseIso(k).getDate()}</span>
            {d?.opens > 0 && <span style={{ position: 'absolute', bottom: 3, width: 4, height: 4, borderRadius: 2, background: 'var(--c-cyan)' }} />}
          </div>
        );
      })}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0', fontSize: 13 }}>
      <span style={{ color: 'var(--gray-500)' }}>{label}</span><span style={{ fontWeight: 600 }}>{value}</span>
    </div>
  );
}

function PatientDetail({ p, period, range }) {
  const u = p.usage;
  const flagged = (p.flagged_days || []);
  const visits = [...(p.visits || [])].reverse();
  return (
    <div style={{ padding: '12px 0 4px' }}>
      <PatientCalendar period={period} range={range} days={p.days} />
      {period !== 'year' && <Legend />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 16, marginTop: 16 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', marginBottom: 6 }}>Training</div>
          <Row label="Planned days" value={p.planned_days} />
          <Row label="Workouts reported" value={p.workouts.length} />
          <Row label="Check-in only" value={p.checkins_only.length} />
          <Row label="Missed planned days" value={p.missed_planned_days.length} />
          <Row label="Exercises ticked done" value={u.exercises_ticked_done} />
          {p.days_with_note > 0 && <Row label="Days with a note" value={p.days_with_note} />}
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', marginBottom: 6 }}>App use</div>
          <Row label="Opens (icon / browser / notification)" value={`${u.opens} (${u.opens_from_home_screen_icon} / ${u.opens_in_browser} / ${u.opens_from_notification})`} />
          <Row label="Back to the app" value={u.returns_to_app} />
          <Row label="Days with the app open" value={u.active_days.length} />
          <Row label="Opened, but no report" value={u.days_opened_without_report.length} />
          <Row label="Time on screen" value={u.seconds_on_screen >= 60 ? `${u.minutes_on_screen} min` : `${u.seconds_on_screen || 0} sec`} />
          <Row label="Notifications" value={u.notifications || '—'} />
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', marginBottom: 6 }}>Taps</div>
          <Row label="Plan / Progress tab" value={`${u.tabs.plan} / ${u.tabs.progress}`} />
          <Row label="Other days opened" value={u.other_days_opened} />
          <Row label="Timer started / finished / stopped" value={`${u.timer.started} / ${u.timer.finished} / ${u.timer.stopped_early}`} />
          <Row label="Finish workout opened / sent / closed" value={`${u.finish_workout.opened} / ${u.finish_workout.sent} / ${u.finish_workout.closed_without_sending}`} />
          {u.finish_workout.send_failed > 0 && <Row label="Send failed" value={u.finish_workout.send_failed} />}
        </div>
      </div>

      {flagged.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', marginBottom: 6 }}>High reports</div>
          {flagged.map(f => (
            <div key={f.date} style={{ fontSize: 13, padding: '3px 0' }}>
              <b>{fmtShort(f.date)}</b>: {f.flags.map(x => FLAG_LABEL[x] || x).join(', ')}
              <span style={{ color: 'var(--gray-500)' }}> · pain {f.pain ?? '–'}, fatigue {f.fatigue ?? '–'}, wellbeing {f.wellbeing ?? '–'}
                {Object.keys(f.effort || {}).length > 0 && `, effort ${Object.entries(f.effort).map(([t, v]) => `${t} ${v}${f.effort_target?.[t] != null ? ` (target ${f.effort_target[t]})` : ''}`).join(', ')}`}</span>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', marginBottom: 6 }}>Entry times</div>
        {visits.length === 0 ? <div style={{ fontSize: 13, color: 'var(--gray-400)' }}>No app use recorded in this period.</div> : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {visits.slice(0, 40).map((v, i) => (
              <span key={i} style={{ fontSize: 12, background: 'var(--gray-50)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: '3px 8px' }}>
                {fmtShort(v.date)} {v.time} · {HOW_LABEL[v.how] || v.how}
              </span>
            ))}
            {visits.length > 40 && <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>+{visits.length - 40} more</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export default function Insights() {
  const [period, setPeriod] = useState('week');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const [reload, setReload] = useState(0);
  const range = useMemo(() => rangeOf(period, offset), [period, offset]);

  useEffect(() => {
    setLoading(true);
    setError(false);
    api.get('/therapist/insights', { params: { from: iso(range.start), to: iso(range.end) } })
      .then(r => setData(r.data))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [range, reload]);

  const patients = useMemo(() => {
    const list = data?.patients || [];
    // Inactive patients only when they did something in the period.
    return list.filter(p => p.status === 'active' || p.workouts.length || p.usage.opened);
  }, [data]);

  const totals = useMemo(() => {
    const t = { patients: patients.length, used: 0, workouts: 0, planned: 0, plannedPast: 0, plannedDone: 0, missed: 0, flagged: 0, opens: 0, secs: 0,
      timer: 0, finish: 0, icon: 0, notif: 0, noReport: 0, times: { morning: 0, afternoon: 0, evening: 0, night: 0 } };
    patients.forEach(p => {
      const u = p.usage;
      if (u.opened) t.used += 1;
      t.workouts += p.workouts.length;
      t.planned += p.planned_days;
      t.missed += p.missed_planned_days.length;
      t.flagged += p.flagged_days.length;
      t.opens += u.opens + u.returns_to_app;
      t.secs += u.seconds_on_screen || 0;
      if (u.timer.started) t.timer += 1;
      if (u.finish_workout.sent) t.finish += 1;
      if (u.opens_from_home_screen_icon) t.icon += 1;
      if (u.notifications === 'granted') t.notif += 1;
      t.noReport += u.days_opened_without_report.length;
      Object.keys(t.times).forEach(k => { t.times[k] += u.time_of_day[k] || 0; });
      const done = (p.days || []).filter(d => d.planned && (d.kind === 'workout' || d.kind === 'checkin')).length;
      t.plannedPast += done + p.missed_planned_days.length;
      t.plannedDone += done;
    });
    return t;
  }, [patients]);

  const buckets = useMemo(() => bucketsFor(period, range, patients), [period, range, patients]);
  const since = data?.usage_recorded_since ? new Date(data.usage_recorded_since) : null;
  const timesMax = Math.max(1, ...Object.values(totals.times));

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 18 }}>
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 2 }}>Insights</h2>
          <p style={{ fontSize: 13, color: 'var(--gray-500)' }}>Training and app use of your patients</p>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {['week', 'month', 'year'].map(p => (
            <button key={p} className={`btn btn-ghost${period === p ? ' active-tab' : ''}`} aria-pressed={period === p}
              onClick={() => { setPeriod(p); setOffset(0); setOpen(null); }}>
              {p[0].toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <button className="btn btn-ghost" aria-label="Previous" onClick={() => setOffset(o => o - 1)}>‹</button>
        <span style={{ fontWeight: 600, minWidth: 150, textAlign: 'center' }}>{range.label}</span>
        <button className="btn btn-ghost" aria-label="Next" onClick={() => setOffset(o => o + 1)} disabled={offset >= 0}>›</button>
      </div>

      {error ? (
        <div className="empty">
          <div className="empty-icon"><Icon name="alert" size={30} /></div>
          <div className="empty-title">Insights did not load</div>
          <div>Check the internet connection and try again.</div>
          <button className="btn btn-primary" onClick={() => setReload(n => n + 1)}>Try again</button>
        </div>
      ) : loading && !data ? (
        <Loading variant="list" label="Loading insights" />
      ) : (
        <>
          <div className="metric-card">
            <div style={{ fontWeight: 700, marginBottom: 12 }}>All patients</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              <Tile label="Used the app" value={`${totals.used} / ${totals.patients}`} sub="patients" />
              <Tile label="Workouts reported" value={totals.workouts} />
              <Tile label="Planned days done" value={pct(totals.plannedDone, totals.plannedPast) != null ? `${pct(totals.plannedDone, totals.plannedPast)}%` : '—'} sub={`${totals.missed} missed`} />
              <Tile label="High reports" value={totals.flagged} sub="days" />
              <Tile label="App opens" value={totals.opens} sub={`${Math.round(totals.secs / 60)} min on screen`} />
              <Tile label="Opened, no report" value={totals.noReport} sub="days" />
            </div>

            <div style={{ marginTop: 18 }}>
              <ActivityChart buckets={buckets} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16, marginTop: 18 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', marginBottom: 6 }}>Features used (patients)</div>
                <Row label="Home-screen icon" value={`${totals.icon} / ${totals.patients}`} />
                <Row label="Notifications on" value={`${totals.notif} / ${totals.patients}`} />
                <Row label="Timer" value={`${totals.timer} / ${totals.patients}`} />
                <Row label="Finish workout sent" value={`${totals.finish} / ${totals.patients}`} />
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-400)', textTransform: 'uppercase', marginBottom: 6 }}>When they open the app</div>
                {[['morning', 'Morning 5–12'], ['afternoon', 'Afternoon 12–17'], ['evening', 'Evening 17–21'], ['night', 'Night 21–5']].map(([k, l]) => (
                  <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '3px 0' }}>
                    <span style={{ width: 110, color: 'var(--gray-500)' }}>{l}</span>
                    <div style={{ flex: 1, height: 8, background: 'var(--gray-100)', borderRadius: 4 }}>
                      <div style={{ width: `${(totals.times[k] / timesMax) * 100}%`, height: 8, background: 'var(--c-cyan)', borderRadius: 4 }} />
                    </div>
                    <span style={{ width: 24, textAlign: 'right' }}>{totals.times[k]}</span>
                  </div>
                ))}
              </div>
            </div>
            {since && <p style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 12 }}>App use is recorded from {since.toLocaleDateString('en-GB')}. Training reports go back further.</p>}
          </div>

          <div className="metric-card">
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Patients</div>
            {patients.length === 0 && <div style={{ fontSize: 13, color: 'var(--gray-400)' }}>No patients yet.</div>}
            {patients.map(p => {
              const isOpen = open === p.id;
              const u = p.usage;
              return (
                <div key={p.id} style={{ borderTop: '1px solid var(--gray-100)' }}>
                  <button onClick={() => setOpen(isOpen ? null : p.id)} aria-expanded={isOpen}
                    style={{ width: '100%', background: 'none', border: 'none', padding: '10px 0', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', textAlign: 'left' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{p.name}{p.status !== 'active' && <span style={{ fontSize: 12, color: 'var(--gray-400)' }}> · inactive</span>}</div>
                      <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>
                        {p.workouts.length} of {p.planned_days} planned days trained · {p.missed_planned_days.length} missed · {u.opens + u.returns_to_app} opens
                        {u.last_seen && ` · last seen ${fmtShort(u.active_days[u.active_days.length - 1])}`}
                      </div>
                    </div>
                    {p.flagged_days.length > 0 && <span style={{ fontSize: 12, background: 'var(--c-amber-bg)', color: 'var(--c-amber-text)', borderRadius: 6, padding: '2px 8px' }}>{p.flagged_days.length} high</span>}
                    {!u.opened && <span style={{ fontSize: 12, background: 'var(--gray-100)', color: 'var(--gray-500)', borderRadius: 6, padding: '2px 8px' }}>no app use</span>}
                    <span className="chevron" style={{ transform: isOpen ? 'rotate(180deg)' : 'none' }}>▼</span>
                  </button>
                  {isOpen && <PatientDetail p={p} period={period} range={range} />}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
