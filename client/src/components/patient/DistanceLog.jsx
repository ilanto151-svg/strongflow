// Walking / running distance for one aerobic exercise.
// Two ways: the phone's GPS while this screen is open, or the patient types it at the end
// (from a watch, Apple Health, a treadmill). Only km, minutes and km/h are kept, never the route.
import { useEffect, useRef, useState } from 'react';
import { startTrack, addFix, resumeTrack, speedKmh, round2 } from '../../utils/distance';
import { requestWakeLock, releaseWakeLock } from '../../utils/timerAlerts';
import Icon from '../shared/Icon';

const gpsSupported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;
const fmtKm = km => (Number(km) >= 10 ? Number(km).toFixed(1) : Number(km).toFixed(2));

export default function DistanceLog({ value, plannedMin, onChange }) {
  const [tracking, setTracking] = useState(false);
  const [live, setLive] = useState(null);        // track state while GPS is on
  const [note, setNote] = useState('');
  const watchRef = useRef(null);
  const lockRef = useRef(null);
  const trackRef = useRef(null);
  const startedRef = useRef(0);
  const [, setTick] = useState(0);
  // The page's save function changes on every render; GPS callbacks use the newest one
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const km = value?.distance_km ?? '';
  const min = value?.duration_min ?? '';

  function save(track) {
    const minutes = Math.round((track.ms / 60000) * 10) / 10;
    onChangeRef.current({ distance_km: round2(track.km), duration_min: minutes, source: 'gps' });
  }

  function stop() {
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
    releaseWakeLock(lockRef.current);
    lockRef.current = null;
    if (trackRef.current) save(trackRef.current);
    setTracking(false);
  }

  async function start() {
    setNote('');
    trackRef.current = startTrack();
    setLive(trackRef.current);
    startedRef.current = Date.now();
    setTracking(true);
    lockRef.current = await requestWakeLock();
    watchRef.current = navigator.geolocation.watchPosition(
      pos => {
        const next = addFix(trackRef.current, {
          lat: pos.coords.latitude, lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy, t: pos.timestamp || Date.now(),
        });
        trackRef.current = next;
        setLive(next);
      },
      err => {
        if (err.code === 1) {
          setNote('Location is off for StrongFlow. You can type the distance below.');
          stop();
        } else {
          setNote('No GPS signal right now. You can type the distance below.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }

  // Screen off or another app: GPS stops on the phone, so the gap is left out, not guessed
  useEffect(() => {
    if (!tracking) return undefined;
    const onVis = async () => {
      if (document.visibilityState === 'hidden') {
        if (trackRef.current) save(trackRef.current);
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
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    releaseWakeLock(lockRef.current);
  }, []);

  const weak = tracking && live && (
    (live.good === 0 && Date.now() - startedRef.current > 20000) || live.weak > live.good
  );
  const speed = tracking && live ? speedKmh(live.km, live.ms / 60000) : speedKmh(km, min || plannedMin);

  return (
    <div className="dist">
      {tracking ? (
        <>
          <div className="dist-live">
            <span className="dist-num"><b>{fmtKm(live?.km || 0)}</b><small>km</small></span>
            <span className="dist-num"><b>{speed ?? '–'}</b><small>km/h</small></span>
            <button className="dist-btn stop" onClick={stop}>Stop</button>
          </div>
          {weak && <div className="dist-note">Weak GPS signal, so the distance may be low. You can fix it below after you stop.</div>}
        </>
      ) : (
        <>
          <div className="dist-row">
            <label className="dist-field">
              <span>Distance</span>
              <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="km" value={km}
                onChange={e => onChange({ distance_km: e.target.value, duration_min: min, source: 'typed' })} />
            </label>
            <label className="dist-field">
              <span>Time</span>
              <input type="number" inputMode="decimal" min="0" step="1" placeholder={plannedMin ? String(plannedMin) : 'min'} value={min}
                onChange={e => onChange({ distance_km: km, duration_min: e.target.value, source: 'typed' })} />
            </label>
            <div className="dist-speed">
              <span>Speed</span>
              <b>{speed != null ? `${speed} km/h` : '–'}</b>
            </div>
          </div>
          {gpsSupported() && (
            <button className="dist-btn" onClick={start}><Icon name="pin" size={16} /> Measure with GPS</button>
          )}
        </>
      )}
      {note && <div className="dist-note">{note}</div>}
    </div>
  );
}
