import { useState, useEffect } from 'react';
import api from '../../utils/api';
import Modal from '../shared/Modal';
import { weekLabel, keyToDate } from '../../utils/calendar';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayLabel(dayKey) {
  return keyToDate(dayKey).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

// Copy the exercises ticked in Select mode to another day, of this patient or another one.
//   patient   – the patient whose plan is open ({ id, name })
//   srcDayKey – the day the exercises are on
//   count     – how many exercises are ticked
//   onCopy    – async fn({ dst_pid, dst_day_key, mode }) ; throws with a message on failure
export default function CopySelectedModal({ patient, srcDayKey, count, onCopy, onClose }) {
  const srcWeek = Math.floor(srcDayKey / 7);
  const srcDow  = ((srcDayKey % 7) + 7) % 7;
  const WEEK_OFFSETS = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(r => srcWeek + r);

  const [patients, setPatients] = useState([]);
  const [dstPid,   setDstPid]   = useState(patient.id);
  const [dstWeek,  setDstWeek]  = useState(srcWeek);
  const [dstDow,   setDstDow]   = useState((srcDow + 1) % 7);
  const [mode,     setMode]     = useState('append');
  const [err,      setErr]      = useState('');
  const [busy,     setBusy]     = useState(false);

  useEffect(() => {
    api.get('/patients').then(r => setPatients((r.data || []).filter(p => p.id !== patient.id))).catch(() => {});
  }, [patient.id]);

  const dstDayKey = dstWeek * 7 + dstDow;
  const samePatient = dstPid === patient.id;
  const targetName = samePatient ? patient.name : (patients.find(p => p.id === dstPid)?.name || '');

  async function handleCopy() {
    if (samePatient && dstDayKey === srcDayKey) { setErr('Pick another day to copy to.'); return; }
    setBusy(true); setErr('');
    try {
      await onCopy({ dst_pid: dstPid, dst_day_key: dstDayKey, mode });
      onClose();
    } catch (e) {
      setErr(e?.response?.data?.error || 'Copy failed. Please try again.');
      setBusy(false);
    }
  }

  const row = (label, children) => (
    <div className="form-row">
      <label className="form-label">{label}</label>
      {children}
    </div>
  );

  return (
    <Modal
      title={`Copy ${count} exercise${count !== 1 ? 's' : ''}`}
      onClose={onClose}
      size="modal-sm"
      footer={
        <>
          {err && <span className="form-error inline" role="alert">{err}</span>}
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleCopy} disabled={busy}>{busy ? 'Copying…' : 'Copy'}</button>
        </>
      }
    >
      <p style={{ fontSize: 13, color: 'var(--gray-600)', marginBottom: 16 }}>
        From <strong>{dayLabel(srcDayKey)}</strong>
      </p>

      {row('Patient',
        <select className="form-input" value={dstPid} onChange={e => { setDstPid(e.target.value); setErr(''); }}>
          <option value={patient.id}>{patient.name} (this patient)</option>
          {patients.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}

      {row('Week',
        <select className="form-input" value={dstWeek} onChange={e => { setDstWeek(+e.target.value); setErr(''); }}>
          {WEEK_OFFSETS.map(o => <option key={o} value={o}>{weekLabel(o)}</option>)}
        </select>
      )}

      {row('Day',
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {DAY_LABELS.map((d, i) => (
            <button
              key={d}
              type="button"
              className={`day-tab${dstDow === i ? ' active' : ''}`}
              style={{ padding: '5px 10px', fontSize: 13 }}
              onClick={() => { setDstDow(i); setErr(''); }}
            >{d}</button>
          ))}
        </div>
      )}

      {row('If the day already has exercises',
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
          {[['append', 'Append (keep existing)'], ['replace', 'Replace (delete existing)']].map(([val, lbl]) => (
            <label key={val} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
              <input type="radio" name="selCopyMode" value={val} checked={mode === val} onChange={() => setMode(val)} />
              {lbl}
            </label>
          ))}
        </div>
      )}

      <p style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 4 }}>
        To <strong>{targetName}</strong>, {dayLabel(dstDayKey)}
      </p>
    </Modal>
  );
}
