// Short summary right after the patient sends Finish workout: big tiles with only what exists
// (time the timers ran today, exercises done, walk distance and speed, effort, pain, fatigue),
// a gold line for new personal bests, and the weekly ring. Done goes back to Today.
import { useEffect, useRef } from 'react';
import Ring from '../shared/Ring';
import Icon from '../shared/Icon';
import { recordTitle } from '../../utils/records';

function Tile({ label, value, unit }) {
  return (
    <div className="ws-tile">
      <small>{label}</small>
      <b>{value}</b>{unit && <i>{unit}</i>}
    </div>
  );
}

export default function WorkoutSummary({ data, weekDone, weekPlanned, onClose }) {
  const btn = useRef(null);
  useEffect(() => { btn.current?.focus(); }, []);
  const { minutes, done, total, km, kmh, effort, pain, fatigue, records = [], dayLabel, queued } = data;
  const has = v => v !== '' && v != null;
  return (
    <div className="ws" role="dialog" aria-modal="true" aria-labelledby="ws-title">
      <div className="ws-inner">
        <div className="ws-hero">
          <Ring value={1} total={1} size={112} stroke={12} color="var(--c-lime)" label={queued ? 'Workout saved' : 'Workout sent'}>
            <Icon name="check" size={44} />
          </Ring>
          <div id="ws-title" className="ws-title">{queued ? 'Workout saved' : 'Workout sent'}</div>
          <div className="ws-sub">{dayLabel} · Great work today</div>
          {queued && (
            <div className="ws-queued"><Icon name="wifiOff" size={15} /> No internet. It will send by itself when you are online.</div>
          )}
        </div>
        <div className="ws-grid">
          {minutes > 0 && <Tile label="Time" value={minutes} unit="min" />}
          {total > 0 && <Tile label="Exercises" value={`${done}/${total}`} />}
          {km > 0 && <Tile label="Distance" value={km} unit="km" />}
          {kmh > 0 && <Tile label="Speed" value={kmh} unit="km/h" />}
          {has(effort) && <Tile label="Effort" value={effort} unit="of 10" />}
          {has(pain) && <Tile label="Pain" value={pain} unit="of 10" />}
          {has(fatigue) && <Tile label="Fatigue" value={fatigue} unit="of 10" />}
          {records.length > 0 && (
            <div className="ws-best"><span aria-hidden="true">★</span><span>{recordTitle(records)}</span></div>
          )}
          {weekPlanned > 0 && (
            <div className="ws-week">
              <Ring value={weekDone} total={weekPlanned} size={36} stroke={5} color="var(--c-violet)"
                label={`${weekDone} of ${weekPlanned} workouts this week`} />
              <div><b>{weekDone}/{weekPlanned}</b> <small>workouts this week</small></div>
            </div>
          )}
        </div>
        <button ref={btn} className="ws-done" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
