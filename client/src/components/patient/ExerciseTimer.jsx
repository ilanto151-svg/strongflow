import Icon from '../shared/Icon';
import { useState, useEffect, useRef, useCallback } from 'react';
import { formatSeconds } from '../../utils/duration';
import { unlockAudio, beep, vibrate, requestWakeLock, releaseWakeLock, speak, voiceOn, setVoiceOn } from '../../utils/timerAlerts';
import { track } from '../../utils/usage';
import Ring from '../shared/Ring';
import { rpeColor } from './AerobicCard';
import { speedKmh } from '../../utils/distance';
import { addTimerMs } from '../../utils/timerTime';
import { subscribeGps, pauseGps, resumeGps, stopGps, isMeasuring } from '../../utils/gpsTracker';

// Floating countdown timer for the patient screen.
// timer = { title, steps: [{ label, seconds, say }] } (say = word spoken when the step starts) — one step for an exercise or rest,
// several steps for an interval workout (it moves to the next interval by itself).
// While it runs, the screen is kept on (where the phone allows it).
// timer.queue (strength only) = the next exercises [{ title, steps }], offered one by one at the end.
export default function ExerciseTimer({ timer, onClose, onNext }) {
  const steps = timer.steps;
  const [idx, setIdx]             = useState(0);
  const [remaining, setRemaining] = useState(steps[0].seconds * 1000); // ms left in this step
  const [running, setRunning]     = useState(true);                    // starts on the tap that opened it
  const [finished, setFinished]   = useState(false);
  const [screenOn, setScreenOn]   = useState(false);
  const [voice, setVoice]         = useState(voiceOn);
  // Big timer that fills the screen, or the small one at the bottom: the patient chooses, and the phone remembers
  const [full, setFull] = useState(() => { try { return localStorage.getItem('sf_timer_full') === '1'; } catch { return false; } });
  function toggleFull() {
    setFull(f => { const n = !f; try { localStorage.setItem('sf_timer_full', n ? '1' : '0'); } catch { /* ignore */ } return n; });
  }
  // Distance measured right now with GPS (from the aerobic card), shown on the big timer
  const [gps, setGps] = useState(null);
  useEffect(() => subscribeGps(v => setGps(v && !v.denied && v.key === timer.gpsKey ? v : null)), [timer.gpsKey]);
  // GPS for a walk or run goes with the timer: it pauses, goes on and ends together with it
  useEffect(() => {
    if (!timer.gpsKey || !isMeasuring(timer.gpsKey)) return;
    if (running) resumeGps(); else pauseGps();
  }, [running, timer.gpsKey]);
  useEffect(() => {
    if (finished && timer.gpsKey && isMeasuring(timer.gpsKey)) stopGps(steps.reduce((sum, st) => sum + st.seconds * 1000, 0));
  }, [finished, timer.gpsKey, steps]);
  const curRef = useRef(null);
  const endAt  = useRef(Date.now() + steps[0].seconds * 1000);
  const lock   = useRef(null);
  const idxRef = useRef(0);

  // ── Keep the screen on while running ─────────────────────────────────────
  const acquire = useCallback(async () => {
    if (lock.current && !lock.current.released) return;
    const l = await requestWakeLock();
    lock.current = l;
    setScreenOn(!!l);
    if (l) l.addEventListener?.('release', () => setScreenOn(false));
  }, []);

  const release = useCallback(() => {
    releaseWakeLock(lock.current);
    lock.current = null;
    setScreenOn(false);
  }, []);

  useEffect(() => {
    if (running) acquire(); else release();
  }, [running, acquire, release]);

  // The phone drops the lock when the app goes to the background; take it again on return.
  useEffect(() => {
    function onVis() { if (document.visibilityState === 'visible' && running) acquire(); }
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [running, acquire]);

  useEffect(() => () => release(), [release]); // on close

  // ── Countdown (based on the clock, so it stays right after the app was in the background) ──
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      let left = endAt.current - Date.now();
      if (left > 0) { setRemaining(left); return; }

      // This step is over: move on through as many steps as the time already passed covers.
      let i = idxRef.current;
      while (left <= 0 && i < steps.length - 1) {
        i += 1;
        left += steps[i].seconds * 1000;
      }
      if (left > 0) {
        idxRef.current = i;
        endAt.current = Date.now() + left;
        setIdx(i);
        setRemaining(left);
        if (steps[i].say) { beep(1, 660); speak(steps[i].say); } else beep(2, 660);
        vibrate([200, 100, 200]);
      } else {
        idxRef.current = steps.length - 1;
        setIdx(steps.length - 1);
        setRemaining(0);
        setRunning(false);
        setFinished(true);
        track('timer_done');
        beep(3, 880);
        speak('Done');
        vibrate([400, 150, 400, 150, 400]);
      }
    }, 250);
    return () => clearInterval(id);
  }, [running, steps]);

  function pause() {
    setRemaining(Math.max(0, endAt.current - Date.now()));
    setRunning(false);
  }
  function resume() {
    unlockAudio();
    endAt.current = Date.now() + remaining;
    setRunning(true);
  }
  function restart() {
    unlockAudio();
    idxRef.current = 0;
    setIdx(0);
    setFinished(false);
    setRemaining(steps[0].seconds * 1000);
    endAt.current = Date.now() + steps[0].seconds * 1000;
    setRunning(true);
    speak(steps[0].say);
  }
  function reset() {
    idxRef.current = 0;
    setIdx(0);
    setFinished(false);
    setRunning(false);
    setRemaining(steps[0].seconds * 1000);
  }
  function skip() {
    if (idx >= steps.length - 1) return;
    const i = idx + 1;
    idxRef.current = i;
    setIdx(i);
    const ms = steps[i].seconds * 1000;
    setRemaining(ms);
    endAt.current = Date.now() + ms;
    if (running) speak(steps[i].say);
  }
  function toggleVoice() {
    const on = !voice;
    track('voice', on ? 'on' : 'off');
    setVoice(on);
    setVoiceOn(on);
    if (on) speak('Voice on');
    else try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  }
  function close() { if (!finished) track('timer_stop'); if (timer.gpsKey && isMeasuring(timer.gpsKey)) stopGps(finished ? totalMs : totalMs - leftMs); release(); onClose(); }
  function nextExercise() {
    const [next, ...rest] = timer.queue || [];
    if (!next || !onNext) return;
    unlockAudio();
    speak(next.steps[0]?.say);
    release();
    onNext({ id: Date.now(), title: next.title, steps: next.steps, queue: rest });
  }
  const nextEx = (timer.queue || [])[0];

  const step  = steps[idx];
  const total = step.seconds * 1000;
  const pct   = finished ? 100 : Math.min(100, Math.max(0, ((total - remaining) / total) * 100));
  const multi = steps.length > 1;
  const phase = finished ? '' : step.say === 'Work' ? ' work' : step.say === 'Rest' ? ' rest' : '';
  // Whole plan in front of the patient on the big timer (interval workouts and set timers)
  const showPlan = full && multi && !step.sets;
  const totalMs  = steps.reduce((sum, st) => sum + st.seconds * 1000, 0);
  const leftMs   = finished ? 0 : remaining + steps.slice(idx + 1).reduce((sum, st) => sum + st.seconds * 1000, 0);
  const runMs    = totalMs - leftMs;  // the one clock: how long the timer has run
  // How long this timer ran, added to today's total when it closes (for the workout summary)
  const runRef = useRef(0);
  runRef.current = runMs;
  useEffect(() => () => addTimerMs(runRef.current), []);
  const planName = st => (st.label || '').replace(/^Interval \d+\s*·\s*/, '') || st.label;

  // Keep the current part in view as the workout moves on
  useEffect(() => {
    if (showPlan) curRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [idx, showPlan]);

  return (
    <div className={`ex-timer${finished ? ' finished' : ''}${phase}${full ? ' full' : ''}${showPlan ? ' with-plan' : ''}`} role="timer" aria-live="polite">
      <div className="ex-timer-head">
        <div style={{ minWidth: 0 }}>
          <div className="ex-timer-title">{timer.title}</div>
          <div className="ex-timer-sub">
            {step.sets ? step.label : <>{step.label}{multi && ` · ${idx + 1} of ${steps.length}`}</>}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
          <button className="ex-timer-size" onClick={toggleFull}
            aria-label={full ? 'Small timer' : 'Full screen timer'}>{full ? 'Small' : 'Full screen'}</button>
          <button className="ex-timer-size ex-timer-sound" onClick={toggleVoice} aria-pressed={voice}
            aria-label={voice ? 'Turn sound off' : 'Turn sound on'}>
            <Icon name={voice ? 'sound' : 'soundOff'} size={15} />{voice ? 'Sound on' : 'Sound off'}
          </button>
          <button className="ex-timer-close" onClick={close} aria-label="Close timer"><Icon name="close" size={18} /></button>
        </div>
      </div>

      {step.sets && !finished && (
        <div className="ex-timer-set">
          <span className="ex-timer-phase">{step.say === 'Rest' ? 'REST' : 'WORK'}</span>
          Set {step.set} of {step.sets}
        </div>
      )}

      {finished ? (
        <div className="ex-timer-time">{steps[steps.length - 1].sets ? '✓ All sets done!' : "✓ Time's up!"}</div>
      ) : (
        <div className="ex-timer-ring">
          <Ring value={100 - pct} total={100} size={showPlan ? 170 : full ? 280 : 180} stroke={showPlan ? 15 : full ? 24 : 16}
            color={step.say === 'Rest' ? 'var(--c-cyan)' : step.say === 'Work' ? 'var(--c-red)' : 'var(--c-lime)'}
            label={`${formatSeconds(remaining / 1000)} left`}>
            <span className="ex-timer-time">{formatSeconds(remaining / 1000)}</span>
          </Ring>
        </div>
      )}

      {!full && gps && (
        <div className="ex-timer-next">{Number(gps.km || 0).toFixed(2)} km · {speedKmh(gps.km, runMs / 60000) ?? '–'} km/h</div>
      )}
      {full && gps && (
        <div className="ex-timer-gps">
          <div><b>{Number(gps.km || 0).toFixed(2)}</b><small>KM</small></div>
          <div><b>{speedKmh(gps.km, runMs / 60000) ?? '–'}</b><small>KM/H</small></div>
          <div><b className="plain">{formatSeconds(runMs / 1000)}</b><small>WORKOUT</small></div>
        </div>
      )}

      {showPlan ? (
        <>
          <ol className="ex-timer-plan" aria-label="Your workout">
            {steps.map((st, i) => {
              const done = finished || i < idx;
              const cur = !finished && i === idx;
              return (
                <li key={i} ref={cur ? curRef : undefined} className={`ex-plan-it${done ? ' done' : ''}${cur ? ' cur' : ''}`}
                  aria-current={cur ? 'step' : undefined}>
                  <span className="ex-plan-n" style={done ? undefined : { background: rpeColor(st.rpe) }}>{done ? '✓' : i + 1}</span>
                  <span className="ex-plan-name" dir="auto">
                    {planName(st)}{st.rpe != null && st.rpe !== '' ? <span className="ex-plan-rpe"> · RPE {st.rpe}</span> : null}
                  </span>
                  <span className="ex-plan-d">{cur ? `${formatSeconds(remaining / 1000)} left` : formatSeconds(st.seconds)}</span>
                  {cur && <span className="ex-plan-bar"><i style={{ width: `${pct}%` }} /></span>}
                </li>
              );
            })}
          </ol>
          <div className="ex-timer-total">
            <span>Whole workout</span>
            <span><b>{formatSeconds(leftMs / 1000)}</b> left of {formatSeconds(totalMs / 1000)}</span>
          </div>
        </>
      ) : multi && !finished && steps[idx + 1] && (
        <div className="ex-timer-next">Next: {steps[idx + 1].label} · {formatSeconds(steps[idx + 1].seconds)}</div>
      )}

      <div className="ex-timer-btns">
        {finished ? (
          <>
            {nextEx && (
              <button className="btn btn-primary" style={{ width: '100%' }} onClick={nextExercise}>
                Next exercise: {nextEx.title} ▶
              </button>
            )}
            <button className={`btn ${nextEx ? 'btn-ghost' : 'btn-primary'}`} onClick={restart}>↻ Again</button>
            <button className="btn btn-ghost" onClick={close}>Close</button>
          </>
        ) : (
          <>
            {running
              ? <button className="btn btn-primary" onClick={pause}><Icon name="pause" size={16} /> Pause</button>
              : <button className="btn btn-primary" onClick={resume}><Icon name="play" size={16} /> Resume</button>}
            <button className="btn btn-ghost" onClick={reset}>Reset</button>
            {multi && idx < steps.length - 1 && <button className="btn btn-ghost" onClick={skip}>Skip ▶▶</button>}
          </>
        )}
      </div>

      {running && screenOn && <div className="ex-timer-note"><Icon name="sun" size={15} /> Screen stays on</div>}
    </div>
  );
}
