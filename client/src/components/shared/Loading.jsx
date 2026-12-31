// Loading shapes that look like the screen that is coming, instead of the word "Loading…".
//   <Loading />                  three grey cards
//   <Loading variant="list" />   rows, for lists and tables
//   <Loading variant="report" /> one report card
//   <PageLoading text="…" />     the whole screen, while the app starts
import Icon from './Icon';

export default function Loading({ variant = 'cards', rows = 3, label = 'Loading' }) {
  const n = Array.from({ length: rows });
  return (
    <div className={`sk sk-${variant}`} role="status" aria-live="polite" aria-label={label}>
      {variant === 'list' && n.map((_, i) => (
        <div key={i} className="sk-row">
          <span className="sk-blk sk-circle" />
          <span className="sk-col">
            <span className="sk-blk sk-line" style={{ width: `${62 - i * 9}%` }} />
            <span className="sk-blk sk-line sm" style={{ width: `${38 + i * 6}%` }} />
          </span>
        </div>
      ))}
      {variant === 'cards' && n.map((_, i) => (
        <div key={i} className="sk-card">
          <span className="sk-blk sk-square" />
          <span className="sk-col">
            <span className="sk-blk sk-line" style={{ width: `${55 + (i % 2) * 15}%` }} />
            <span className="sk-nums">
              <span className="sk-blk sk-num" /><span className="sk-blk sk-num" /><span className="sk-blk sk-num" />
            </span>
          </span>
        </div>
      ))}
      {variant === 'report' && n.map((_, i) => (
        <div key={i} className="sk-card sk-col">
          <span className="sk-blk sk-line" style={{ width: '45%' }} />
          <span className="sk-nums">
            <span className="sk-blk sk-big" /><span className="sk-blk sk-big" /><span className="sk-blk sk-big" />
          </span>
          <span className="sk-blk sk-line sm" style={{ width: '70%' }} />
        </div>
      ))}
    </div>
  );
}

export function PageLoading({ text = 'Loading' }) {
  return (
    <div className="sk-page" role="status" aria-live="polite">
      <span className="sk-ring" aria-hidden="true"><Icon name="activity" size={26} /></span>
      <span className="sk-page-text">{text}</span>
    </div>
  );
}
