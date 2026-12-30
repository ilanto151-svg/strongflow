// Fireworks when the patient finishes the day's workout: a few bursts in the app's colours,
// the workout badge in the middle and one short buzz. A tap closes it, and it closes by itself.
import { useEffect, useRef } from 'react';
import Icon from '../shared/Icon';

const COLORS = ['var(--c-lime)', 'var(--c-cyan)', 'var(--c-violet)', 'var(--c-red)', 'var(--c-amber)'];
// Where each firework bursts (percent of the screen) and when
const BURSTS = [
  { x: 22, y: 24, delay: 0 },
  { x: 78, y: 20, delay: 0.35 },
  { x: 50, y: 12, delay: 0.7 },
  { x: 30, y: 70, delay: 1.0 },
  { x: 74, y: 66, delay: 1.3 },
];

export default function DayComplete({ onClose }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    try { if (navigator.vibrate) navigator.vibrate([40, 80, 40, 80, 120]); } catch { /* not on this phone */ }
    const t = setTimeout(() => close.current(), 3200);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="sf-celebrate" role="status" aria-live="polite" onClick={onClose}>
      {BURSTS.map((b, n) => (
        <div key={n} className="sf-fw" aria-hidden="true" style={{ left: `${b.x}%`, top: `${b.y}%` }}>
          {Array.from({ length: 18 }, (_, i) => (
            <span key={i} className="sf-fw-spark"
              style={{ '--a': `${i * 20}deg`, background: COLORS[(i + n) % COLORS.length], animationDelay: `${b.delay}s` }} />
          ))}
        </div>
      ))}
      <div className="sf-celebrate-badge" aria-hidden="true"><Icon name="dumbbell" size={54} /></div>
      <div className="sf-celebrate-title">Workout complete</div>
      <div className="sf-celebrate-sub">Great work today</div>
    </div>
  );
}
