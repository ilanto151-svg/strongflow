// Short celebration when the patient finishes every exercise of the day: the rings close,
// a few sparks fly out and the phone buzzes once. A tap closes it, and it closes by itself.
import { useEffect, useRef } from 'react';

const COLORS = ['var(--c-lime)', 'var(--c-cyan)', 'var(--c-violet)', 'var(--c-red)', 'var(--c-amber)'];

export default function DayComplete({ onClose }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    try { if (navigator.vibrate) navigator.vibrate([30, 60, 80]); } catch { /* not on this phone */ }
    const t = setTimeout(() => close.current(), 2600);
    return () => clearTimeout(t);
  }, []);
  const rings = [
    { r: 90, c: 'var(--c-lime)' },
    { r: 68, c: 'var(--c-cyan)' },
    { r: 46, c: 'var(--c-violet)' },
  ];
  return (
    <div className="sf-celebrate" role="status" aria-live="polite" onClick={onClose}>
      <div className="sf-celebrate-rings" aria-hidden="true">
        <svg width="200" height="200" viewBox="0 0 200 200" style={{ transform: 'rotate(-90deg)' }}>
          {rings.map(({ r, c }) => (
            <circle key={r} cx="100" cy="100" r={r} fill="none" stroke={c} strokeWidth="16" strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 8px color-mix(in srgb, ${c} var(--ring-glow, 45%), transparent))` }} />
          ))}
        </svg>
        {Array.from({ length: 14 }, (_, i) => (
          <span key={i} className="sf-spark" style={{ '--a': `${i * (360 / 14)}deg`, background: COLORS[i % COLORS.length], animationDelay: `${(i % 3) * 0.05}s` }} />
        ))}
      </div>
      <div className="sf-celebrate-title">Day complete</div>
      <div className="sf-celebrate-sub">Great work today</div>
    </div>
  );
}
