// One aerobic exercise as a short card, for phones and tablets.
// Same content as the desktop card: photo, name, how to / equipment, one Start button,
// one calm row per interval, rest, notes, link, thumbs, Done.
import { useState } from 'react';
import { RPE } from '../../constants';
import { formatSeconds } from '../../utils/duration';
import Icon from '../shared/Icon';
import DistanceLog from './DistanceLog';

// Colour of an interval by its effort: hard = coral, middle = amber, easy = cyan, no RPE = violet
export function rpeColor(rpe) {
  const n = Number(rpe);
  if (rpe === '' || rpe == null || Number.isNaN(n)) return 'var(--c-violet)';
  if (n >= 6) return 'var(--c-red)';
  if (n >= 4) return 'var(--c-amber)';
  return 'var(--c-cyan)';
}

function sameForAll(rows, key) {
  const vals = rows.map(r => (r[key] || '').trim()).filter(Boolean);
  return vals.length === rows.length && vals.length > 0 && vals.every(v => v === vals[0]) ? vals[0] : null;
}

export default function AerobicCard({
  ex, meta, done, intervals, equipLabels, incline,
  durSec, restSec, ivSteps, ivTotal,
  onStartAll, onStartFrom, onStartPlain, onStartRest,
  rating, onRate, onToggleDone, onOpenImage,
  distance, onDistance,
}) {
  const imgSrc = ex.img_data || ex.img_url;
  // Every interval the therapist added is shown, also one with only a name (like Cool-down)
  const rows = intervals.map((r, i) => ({ ...r, i }));
  const commonEquip = rows.length > 1 ? sameForAll(rows, 'equipment') : (rows[0]?.equipment || null);
  const equipment = [ex.equipment, commonEquip, ...equipLabels].filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i).join(', ');
  const boxEquip = [ex.equipment, commonEquip].filter(Boolean).map(v => v.trim().toLowerCase());
  const stepByRow = Object.fromEntries(ivSteps.map(st => [st.row, st]));
  const minutes = d => (/^\d+(\.\d+)?$/.test(String(d).trim()) ? `${d} min` : d);
  const [open, setOpen] = useState(false);
  const [distOpen, setDistOpen] = useState(false);
  const hasDist = distance && (distance.distance_km !== '' && distance.distance_km != null);

  return (
    <div className={`str-card aer-card${done ? ' done' : ''}`}>
      <div className="str-card-top">
        <button className="p-ex-icon-btn" onClick={onOpenImage} aria-label={`Show picture of ${ex.name}`}>
          {imgSrc ? (
            <img crossOrigin={/\/api\/img\//.test(imgSrc) ? 'anonymous' : undefined} src={imgSrc} alt=""
              className="str-card-img" style={ex.img_split ? { objectPosition: '0% 50%' } : undefined} />
          ) : (
            <div className="ex-icon str-card-img" style={{ background: meta.bg, color: meta.color }}>
              {ex.image || <Icon name={meta.iconName} size={22} />}
            </div>
          )}
        </button>
        <button className="str-card-info str-card-toggle" onClick={() => setOpen(o => !o)} aria-expanded={open}>
          <div className="str-card-name" dir="auto">{ex.name}</div>
          {ex.duration && (
            <div className="str-stats">
              <span className="str-stat"><b dir="auto">{String(ex.duration).replace(/\s*min(utes)?$/i, '')}</b><small>{/^\d+(\.\d+)?(\s*min(utes)?)?$/i.test(String(ex.duration).trim()) ? 'min' : 'time'}</small></span>
            </div>
          )}
          <span className="str-card-more">{open ? 'Less' : 'Details'}<Icon name="chevronDown" size={14} style={{ transform: open ? 'rotate(180deg)' : 'none' }} /></span>
        </button>
        <button className={`check-btn${done ? ' done' : ''}`} onClick={onToggleDone}
          aria-pressed={done} aria-label={done ? `${ex.name}: done` : `Mark ${ex.name} as done`}>
          {done ? '✓' : ''}
        </button>
      </div>

      {ivSteps.length > 0 ? (
        <button className="aer-start" onClick={onStartAll}>
          ▶ Start {ivSteps.length > 1 ? `${ivSteps.length} intervals` : ''} · {formatSeconds(ivTotal)}
        </button>
      ) : durSec ? (
        <button className="aer-start" onClick={onStartPlain}>▶ Start · {ex.duration}</button>
      ) : null}

      {ivSteps.length > 1 && ivTotal > 0 && (
        <div className="sf-ivbar" aria-hidden="true">
          {ivSteps.map((st, k) => (
            <span key={k} style={{ flex: st.seconds, background: rpeColor(rows[st.row]?.rpe) }} />
          ))}
        </div>
      )}

      {rows.length > 0 && (
        <ol className="aer-rows">
          {rows.map(r => {
            const st = stepByRow[r.i];
            const details = [
              r.target_hr ? ['HR', r.target_hr] : null,
              r.speed ? ['Speed', r.speed] : null,
              r.incline ? ['Incline', r.incline] : null,
              // Equipment already written in the box above is not repeated
              r.equipment && !boxEquip.includes(r.equipment.trim().toLowerCase()) ? ['', r.equipment] : null,
            ].filter(Boolean);
            // RPE is the detail used most, so it sits on the top line next to the time
            const rpe = r.rpe != null && r.rpe !== '' ? `${r.rpe} ${RPE[r.rpe] || ''}`.trim() : null;
            return (
              <li key={r.id || r.i} className="aer-row">
                <span className="aer-row-num" style={{ background: rpeColor(r.rpe), color: '#000' }}>{r.i + 1}</span>
                <div className="aer-row-title" dir="auto">{r.intensity || `Interval ${r.i + 1}`}</div>
                {rpe ? <span className="aer-row-rpe"><span className="aer-k">RPE </span>{rpe}</span> : <span />}
                {st ? (
                  <button className="aer-row-play" title="Start from this interval" onClick={() => onStartFrom(r.i)}>
                    ▶ {minutes(r.duration)}
                  </button>
                ) : r.duration ? <span className="aer-row-dur">{minutes(r.duration)}</span> : <span />}
                {details.length > 0 && (
                  <div className="aer-row-details">
                    {details.map(([k, v], n) => (
                      <span key={n}>
                        {n > 0 && <span className="aer-sep"> · </span>}
                        {k && <span className="aer-k">{k} </span>}
                        <span className="aer-v" dir="auto">{v}</span>
                      </span>
                    ))}
                  </div>
                )}
                {r.description && <div className="aer-row-note" dir="auto">{r.description}</div>}
              </li>
            );
          })}
        </ol>
      )}

      {restSec > 0 && (
        <div className="str-card-meta">
          <button className="timer-chip rest" onClick={onStartRest}>Rest {ex.rest}</button>
        </div>
      )}

      {onDistance && (distOpen || hasDist ? (
        <DistanceLog value={distance} plannedMin={durSec ? Math.round(durSec / 60) : null} onChange={onDistance} />
      ) : (
        <button className="dist-open" onClick={() => setDistOpen(true)}>
          <Icon name="pin" size={15} /> Distance and speed
        </button>
      ))}

      {open && (
        <div className="str-card-details">
      {(ex.description || equipment || incline || ex.distance || ex.speed || (rows.length > 0 && ex.duration)) && (
        <dl className="str-info">
          {ex.description && (<><dt>How to do it</dt><dd dir="auto">{ex.description}</dd></>)}
          {rows.length > 0 && ex.duration && (<><dt>Time</dt><dd dir="auto">{minutes(ex.duration)}</dd></>)}
          {ex.distance && (<><dt>Distance</dt><dd dir="auto">{ex.distance}</dd></>)}
          {ex.speed && (<><dt>Speed</dt><dd dir="auto">{ex.speed}</dd></>)}
          {equipment && (<><dt>Equipment</dt><dd dir="auto">{equipment}</dd></>)}
          {incline && (<><dt>Incline</dt><dd dir="auto">{incline}</dd></>)}
        </dl>
      )}

      {ex.notes && <div className="str-card-note">{ex.notes}</div>}

      <div className="str-card-foot">
        {ex.link ? <a href={ex.link} target="_blank" rel="noreferrer">🔗 Reference</a> : <span />}
        <div className="str-rate">
          {[true, false].map(liked => {
            const active = rating === (liked ? 'liked' : 'disliked');
            return (
              <button key={liked ? 'up' : 'down'} aria-pressed={active}
                className={`str-rate-btn${active ? (liked ? ' liked' : ' disliked') : ''}`}
                onClick={() => onRate(liked)} title={liked ? 'Like this exercise' : 'Dislike this exercise'}>
                <Icon name={liked ? 'thumbUp' : 'thumbDown'} size={17} />
              </button>
            );
          })}
        </div>
      </div>
        </div>
      )}
    </div>
  );
}
