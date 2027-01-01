// Walking / running distance for one aerobic exercise.
// GPS runs on the workout timer's one clock: with the switch on, Start starts it, Pause pauses it,
// and it ends with the timer. Or "Enter data manually": any two of distance, time and speed.
// Only km, minutes and km/h are kept, never the route.
import { useEffect, useRef, useState } from 'react';
import { speedKmh, round2, solveDistance } from '../../utils/distance';
import { gpsSupported, gpsWanted, setGpsWanted, subscribeGps, registerGpsSaver } from '../../utils/gpsTracker';
import { newRecords, recordTitle } from '../../utils/records';
import Modal from '../shared/Modal';
import Icon from '../shared/Icon';

const SPARKS = [[-70, -60], [-20, -80], [20, -70], [60, -90], [100, -64], [140, -84], [180, -58], [-50, 60], [10, 74], [90, 70], [150, 62], [200, 40]];
const fmtKm = km => (Number(km) >= 10 ? Number(km).toFixed(1) : Number(km).toFixed(2));

export default function DistanceLog({ gpsKey, value, plannedMin, onChange, hasTimer, best }) {
  const [gps, setGps] = useState(null);          // what GPS measures now, for this exercise
  const [denied, setDenied] = useState(false);
  const [sheet, setSheet] = useState(false);     // "I have the distance" window
  const [draft, setDraft] = useState({ km: '', min: '', kmh: '' });
  const [edited, setEdited] = useState([]);      // the two fields typed last
  const [gpsOn, setGpsOn] = useState(gpsWanted);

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
  const kmh = km && min ? speedKmh(km, min) : null;

  // Personal bests: a short gold animation once when a new record comes in, then the tag stays
  const records = km != null ? newRecords({ km, min, kmh }, best) : [];
  const recKey = records.join(',') + '|' + km + '|' + min;
  const seenRef = useRef(null);
  const [play, setPlay] = useState(false);
  useEffect(() => {
    if (seenRef.current === null) { seenRef.current = recKey; return; }  // opened with it already: no animation
    if (records.length && recKey !== seenRef.current) {
      setPlay(false);
      requestAnimationFrame(() => setPlay(true));
      const id = setTimeout(() => setPlay(false), 1800);
      seenRef.current = recKey;
      return () => clearTimeout(id);
    }
    seenRef.current = recKey;
    return undefined;
  }, [recKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const beforeText = records.map(k => k === 'speed' ? `${best.kmh} km/h` : k === 'distance' ? `${best.km} km` : `${best.min} min`).join(' · ');
  const rec = k => (records.includes(k) ? 'dist-rec' : undefined);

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
    // Measuring now: the numbers are on the timer, the card only says so
    body = (
      <div className="dist-live-line">
        <Icon name="pin" size={15} /> Measuring with GPS on the timer · <b>{fmtKm(gps.km || 0)} km</b>
        {gps.paused && <span className="dist-muted"> · paused</span>}
      </div>
    );
  } else if (km != null) {
    body = (
      <div className={`dist-best${play ? ' play' : ''}`}>
        <div className="dist-done">
          {records.length > 0 && <span className="dist-star" aria-hidden="true">★</span>}
          {records.length > 0 && SPARKS.map(([x, y], i) => (
            <span key={i} className="dist-spark" aria-hidden="true"
              style={{ left: 40 + i * 20, '--x': `${x}px`, '--y': `${y}px`, animationDelay: `${i * 0.04}s` }} />
          ))}
          <span className="dist-ok"><Icon name="check" size={14} /></span>
          <div className="dist-done-v">
            <span className={rec('distance')}>{fmtKm(km)} km</span>
            {min ? <> · <span className={rec('time')}>{min} min</span></> : null}
            {kmh ? <> · <span className={rec('speed')}>{kmh} km/h</span></> : null}
            <small>Goes with your Finish workout report</small>
          </div>
          <button className="dist-change" onClick={openSheet}>Change</button>
        </div>
        {records.length > 0 && (
          <div className="dist-badge" role="status">
            <span aria-hidden="true">★</span>
            <span>{recordTitle(records)}<small>{records.length > 1 ? 'Before: ' : 'Your best before: '}{beforeText}</small></span>
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <>
        {hasTimer && gpsSupported() && (
          <label className="dist-sw">
            <span>
              <span className="t">Measure distance with GPS</span>
              <span className="s">On the same clock as the timer. Turn off on a treadmill</span>
            </span>
            <input type="checkbox" role="switch" checked={gpsOn}
              onChange={e => { setGpsOn(e.target.checked); setGpsWanted(e.target.checked); }} />
          </label>
        )}
        <button className="dist-manual" onClick={openSheet}>Enter data manually</button>
      </>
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
