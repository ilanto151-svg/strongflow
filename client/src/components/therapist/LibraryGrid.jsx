import { useMemo, useState } from 'react';
import { TYPE_META } from '../../constants';
import Icon from '../shared/Icon';

// The therapist's exercises as big pictures, two in a row, with search and a type filter.
// Used to pick an exercise for a patient's day, and on the Library screen to edit them.
export default function LibraryGrid({ items, onPick, onDelete, actionLabel = 'Add' }) {
  const [query, setQuery] = useState('');
  const [type, setType]   = useState('all');

  const counts = useMemo(() => {
    const c = {};
    items.forEach(x => { c[x.type] = (c[x.type] || 0) + 1; });
    return c;
  }, [items]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(x =>
      (type === 'all' || x.type === type) &&
      (!q || x.name.toLowerCase().includes(q) || (x.equipment || '').toLowerCase().includes(q))
    );
  }, [items, query, type]);

  return (
    <div>
      <div className="lib-search">
        <Icon name="search" size={17} style={{ color: 'var(--gray-400)' }} />
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name or equipment" aria-label="Search the library" />
      </div>
      <div className="lib-chips" role="group" aria-label="Exercise type">
        <button className={`lib-chip${type === 'all' ? ' on' : ''}`} aria-pressed={type === 'all'} onClick={() => setType('all')}>All {items.length}</button>
        {Object.entries(TYPE_META).filter(([k]) => counts[k]).map(([k, m]) => (
          <button key={k} className={`lib-chip${type === k ? ' on' : ''}`} aria-pressed={type === k} onClick={() => setType(k)}>
            <span className="plan-dot" style={{ background: m.ring }} />{m.label} {counts[k]}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="lib-none">No exercises match.</p>
      ) : (
        <div className="lib-grid">
          {shown.map(x => {
            const meta = TYPE_META[x.type] || TYPE_META.other;
            return (
              <div key={x.id} className="lib-cell">
              <button type="button" className="lib-tile" onClick={() => onPick(x)} aria-label={`${actionLabel} ${x.name}`}>
                <span className="lib-pic">
                  {x.img_data
                    ? <img src={x.img_data} alt="" loading="lazy" crossOrigin={/\/api\/img\//.test(x.img_data) ? 'anonymous' : undefined}
                        style={x.img_split ? { objectPosition: '0% 50%' } : undefined} />
                    : <Icon name={meta.iconName} size={34} style={{ color: meta.color }} />}
                </span>
                <span className="lib-name">{x.name}</span>
                <span className="lib-meta"><span className="plan-dot" style={{ background: meta.ring }} />{[meta.label, x.equipment].filter(Boolean).join(' · ')}</span>
              </button>
              {onDelete && (
                <button type="button" className="lib-del" onClick={() => onDelete(x)} aria-label={`Delete ${x.name}`}>
                  <Icon name="trash" size={16} />
                </button>
              )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
