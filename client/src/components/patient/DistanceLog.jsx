// Walking / running distance for one aerobic exercise.
// GPS starts by itself with the exercise timer (Start), or the patient taps "Measure my walk".
// Or "I have the distance": type any two of distance, time and speed, and the app works out the third.
// Only km, minutes and km/h are kept, never the route.
import { useEffect, useState } from 'react';
import { speedKmh, round2, solveDistance } from '../../utils/distance';
import { formatSeconds } from '../../utils/duration';
import { gpsSupported, startGps, stopGps, subscribeGps, registerGpsSaver } from '../../utils/gpsTracker';
import Modal from '../shared/Modal';
import Icon from '../shared/Icon';

const fmtKm = km => (Number(km) >= 10 ? Number(km).toFixed(1) : Number(km).toFixed(2));

export default function DistanceLog({ gpsKey, value, plannedMin, onChange }) {
  const [gps, setGps] = useState(null);          // what GPS measures now, for this exercise
  const [denied, setDenied] = useState(false);
  const [sheet, setSheet] = useState(false);     // "I have the distance" window
  const [draft, setDraft] = useState({ km: '', min: '', kmh: '' });
  const [edited, setEdited] = useState([]);      // the two fields typed last

  useEffect(() => subscribeGps(v => {
    if (v && v.key !== gpsKey) { setGps(null); return; }
    if (v?.denied) { setDenied(true); setGps(null); return; }
    setGps(v);
    if (v) setDenied(false);
  }), [gpsKey]);

  // When the measurement ends (Stop, or the timer ends), save km, minutes and speed on this card
  useEffect(() => registerGpsSaver(gpsKey, track => {
    onChange({ distance_km: round2(track.km), duration_min: Math.round((track.ms / 60000) * 10) / 10, source: 'gps' });
  }), [gpsKey, onChange]);

  const km = Number(value?.distance_km) > 0 ? Number(value.distance_km) : null;
  const min = Number(value?.duration_min) > 0 ? Number(value.duration_min) : (plannedMin || null);

  function openSheet() {
    const kmh = km && min ? speedKmh(km, min) : null;
    setDraft({ km: km != null ? String(km) : '', min: min != null ? String(min) : '', kmh: kmh != null ? String(kmh) : '' });
    setEdited(km != null ? ['km', 'min'] : ['min']);
    setSheet(true);
  }
  function typeField(field, text) {
    const clean = text.replace(',', '.');
    const order = [...edited.filter(f => f !== field), field].slice(-2);
    setEdited(order);
    setDraft(d => solveDistance({ ...d, [field]: clean }, order));
  }
  function saveSheet() {
    onChange({ distance_km: round2(Number(draft.km)), duration_min: draft.min, source: 'typed' });
    setSheet(false);
  }

  let body;
  if (gps) {
    body = (
      <div className="dist">
        <div className="dist-big">
          <div><b>{fmtKm(gps.km || 0)}</b><small>KM</small></div>
          <div><b>{gps.kmh ?? '–'}</b><small>KM/H</small></div>
          <div><b className="plain">{formatSeconds((gps.ms || 0) / 1000)}</b><small>TIME</small></div>
        </div>
        <button className="dist-stop" onClick={stopGps}>{gps.paused ? 'End measuring' : 'Stop'}</button>
        <div className="dist-note">
          {gps.paused ? 'Paused with the timer.'
            : gps.error === 'no-signal' ? 'No GPS signal right now. Keep going, or stop and use "I have the distance".'
            : gps.weak ? 'Weak GPS signal, so the distance may come out low. You can change it after you stop.'
            : 'Keep this screen open. If the phone locks, that part is not counted.'}
        </div>
      </div>
    );
  } else if (km != null) {
    body = (
      <div className="dist-done">
        <span className="dist-ok"><Icon name="check" size={14} /></span>
        <div className="dist-done-v">
          {fmtKm(km)} km{min ? ` · ${min} min` : ''}{speedKmh(km, min) ? ` · ${speedKmh(km, min)} km/h` : ''}
          <small>Goes with your Finish workout report</small>
        </div>
        <button className="dist-change" onClick={openSheet}>Change</button>
      </div>
    );
  } else {
    body = (
      <div className="dist-two">
        {gpsSupported() && (
          <button className="dist-choice" onClick={() => { setDenied(false); startGps(gpsKey); }}>
            <Icon name="pin" size={20} />
            <span className="t">Measure my walk</span>
            <span className="s">Starts by itself when you tap Start. Or tap here to measure without the timer</span>
          </button>
        )}
        <button className="dist-choice" onClick={openSheet}>
          <Icon name="activity" size={20} />
          <span className="t">I have the distance</span>
          <span className="s">From a watch, Health or a treadmill</span>
        </button>
      </div>
    );
  }

  const field = (key, label, unit) => (
    <label className="dist-f">
      <span>{label}</span>
      <input type="text" inputMode="decimal" value={draft[key]} placeholder="–"
        onChange={e => typeField(key, e.target.value)} aria-label={`${label} in ${unit}`}
        className={edited.includes(key) ? '' : 'calc'} />
      <small>{unit}</small>
    </label>
  );

  return (
    <>
      {body}
      {denied && !gps && <div className="dist-note">Location is off for StrongFlow, so the phone can’t measure. You can use "I have the distance".</div>}
      {sheet && (
        <Modal title="Your walk" onClose={() => setSheet(false)} size="modal-sm"
          footer={<>
            {km != null && <button className="btn btn-ghost" onClick={() => { onChange(null); setSheet(false); }}>Remove</button>}
            <button className="btn btn-primary" disabled={!(Number(draft.km) > 0)} onClick={saveSheet}>Save</button>
          </>}>
          <p className="dist-help">Fill in any two. The app works out the third.</p>
          <div className="dist-3">
            {field('km', 'Distance', 'km')}
            {field('min', 'Time', 'min')}
            {field('kmh', 'Speed', 'km/h')}
          </div>
        </Modal>
      )}
    </>
  );
}
