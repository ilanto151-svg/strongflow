// A progress ring: a circle that fills as the value moves toward the total.
export default function Ring({ value = 0, total = 1, color = 'var(--lime)', size = 84, stroke = 10, label, children }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = total > 0 ? Math.min(1, Math.max(0, value / total)) : 0;
  return (
    <div className="sf-ring-wrap" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ filter: p > 0 ? `drop-shadow(0 0 6px color-mix(in srgb, ${color} var(--ring-glow, 45%), transparent))` : 'none' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeOpacity={0.2} strokeWidth={stroke} />
        {p > 0 && (
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke}
            strokeLinecap="round" strokeDasharray={`${(c * p).toFixed(1)} ${c.toFixed(1)}`}
            style={{ transition: 'stroke-dasharray .4s ease' }} />
        )}
      </svg>
      <div className="sf-ring-mid">{children}</div>
    </div>
  );
}
