// Walking / running distance for one aerobic exercise.
// Two clear choices: "Measure my walk" (the phone's GPS while this screen is open)
// or "I have the distance" (typed from a watch, Apple Health or a treadmill).
// Only km, minutes and km/h are kept, never the route.
import { useEffect, useRef, useState } from 'react';
import { startTrack, addFix, resumeTrack, speedKmh, round2 } from '../../utils/distance';
import { requestWakeLock, releaseWakeLock } from '../../utils/timerAlerts';
import { formatSeconds } from '../../utils/duration';
import { setLiveDistance } from '../../utils/liveDistance';
import Modal from '../shared/Modal';
import Icon from '../shared/Icon';

const gpsSupported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;
const fmtKm = km => (Number(km) >= 10 ? Number(km).toFixed(1) : Number(km).toFixed(2));

export default function DistanceLog({ value, plannedMin, onChange }) {
  const [tracking, setTracking] = useState(false);
  const [live, setLive] = useState(null);        // track state while GPS is on
  const [note, setNote] = useState('');
  const [sheet, setSheet] = useState(false);     // "I have the distance" window
  const [draftKm, setDraftKm] = useState('');
  const [draftMin, setDraftMin] = useState('');
  const [, setTick] = useState(0);
  const watchRef = useRef(null);
  const lockRef = useRef(null);
  const trackRef = useRef(null);
  const startedRef = useRef(0);
  // The page's save function changes on every render; GPS callbacks use the newest one
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const km = Number(value?.distance_km) > 0 ? Number(value.distance_km) : null;
  const min = Number(value?.duration_min) > 0 ? Number(value.duration_min) : (plannedMin || null);

  function save(track) {
    const minutes = Math.round((track.ms / 60000) * 10) / 10;
    onChangeRef.current({ distance_km: round2(track.km), duration_min: minutes, source: 'gps' });
  }

  function stop() {
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
    releaseWakeLock(lockRef.current);
    lockRef.current = null;
    if (trackRef.current && trackRef.current.km > 0) save(trackRef.current);
    setLiveDistance(null);
    setTracking(false);
  }

  async function start() {
    setNote('');
    trackRef.current = startTrack();
    setLive(trackRef.current);
    startedRef.current = Date.now();
    setTracking(true);
    setLiveDistance({ km: 0, kmh: null, ms: 0 });
    lockRef.current = await requestWakeLock();
    watchRef.current = navigator.geolocation.watchPosition(
      pos => {
        const next = addFix(trackRef.current, {
          lat: pos.coords.latitude, lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy, t: pos.timestamp || Date.now(),
        });
        trackRef.current = next;
        setLive(next);
        setLiveDistance({ km: next.km, kmh: speedKmh(next.km, next.ms / 60000), ms: next.ms });
      },
      err => {
        if (err.code === 1) {
          setNote('Location is off for StrongFlow, so the phone can’t measure. You can use "I have the distance".');
          stop();
        } else {
          setNote('No GPS signal right now. Keep walking, or stop and use "I have the distance".');
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }

  function openSheet() {
    setDraftKm(km != null ? String(km) : '');
    setDraftMin(min != null ? String(min) : '');
    setSheet(true);
  }
  function saveSheet() {
    onChange({ distance_km: draftKm, duration_min: draftMin, source: 'typed' });
    setSheet(false);
  }

  // Screen off or another app: GPS stops on the phone, so the gap is left out, not guessed
  useEffect(() => {
    if (!tracking) return undefined;
    const onVis = async () => {
      if (document.visibilityState === 'hidden') {
        if (trackRef.current && trackRef.current.km > 0) save(trackRef.current);
      } else {
        trackRef.current = resumeTrack(trackRef.current);
        setNote('GPS paused while the screen was off. That part is not counted.');
        lockRef.current = await requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [tracking]); // eslint-disable-line react-hooks/exhaustive-deps

  // Redraw every few seconds so a weak-signal note shows even when no fix arrives
  useEffect(() => {
    if (!tracking) return undefined;
    const id = setInterval(() => setTick(n => n + 1), 5000);
    return () => clearInterval(id);
  }, [tracking]);

  // Leaving the screen stops GPS
  useEffect(() => () => {
    if (watchRef.current != null) {
      navigator.geolocation.clearWatch(watchRef.current);
      setLiveDistance(null);
    }
    releaseWakeLock(lockRef.current);
  }, []);

  const weak = tracking && live && (
    (live.good === 0 && Date.now() - startedRef.current > 20000) || live.weak > live.good
  );
  const sheetSpeed = speedKmh(draftKm, draftMin);

  let body;
  if (tracking) {
    body = (
      <div className="dist">
        <div className="dist-big">
          <div><b>{fmtKm(live?.km || 0)}</b><small>KM</small></div>
          <div><b>{speedKmh(live?.km, (live?.ms || 0) / 60000) ?? '–'}</b><small>KM/H</small></div>
          <div><b className="plain">{formatSeconds((live?.ms || 0) / 1000)}</b><small>TIME</small></div>
        </div>
        <button className="dist-stop" onClick={stop}>Stop</button>
        <div className="dist-note">
          {weak
            ? 'Weak GPS signal, so the distance may come out low. You can change it after you stop.'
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
          <button className="dist-choice" onClick={start}>
            <Icon name="pin" size={20} />
            <span className="t">Measure my walk</span>
            <span className="s">The phone counts distance and speed while this screen is open</span>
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

  return (
    <>
      {body}
      {note && <div className="dist-note">{note}</div>}
      {sheet && (
        <Modal title="How far did you walk?" onClose={() => setSheet(false)} size="modal-sm"
          footer={<>
            {km != null && <button className="btn btn-ghost" onClick={() => { onChange(null); setSheet(false); }}>Remove</button>}
            <button className="btn btn-primary" disabled={!(Number(draftKm) > 0)} onClick={saveSheet}>Save</button>
          </>}>
          <label className="dist-km">
            <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.0"
              value={draftKm} onChange={e => setDraftKm(e.target.value)} aria-label="Distance in km" />
            <span>km</span>
          </label>
          <label className="dist-min">
            <span>Time</span>
            <input type="number" inputMode="decimal" min="0" step="1" value={draftMin}
              onChange={e => setDraftMin(e.target.value)} aria-label="Time in minutes" />
            <span>min</span>
          </label>
          <div className="dist-res">{sheetSpeed ? <>That is <b>{sheetSpeed} km/h</b></> : 'Type the km and the app works out your speed.'}</div>
        </Modal>
      )}
    </>
  );
}
