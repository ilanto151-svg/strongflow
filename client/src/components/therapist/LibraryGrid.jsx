import { useMemo, useState } from 'react';
import { TYPE_META, BODY_AREAS, bodyAreaLabel } from '../../constants';
import { ConfirmModal } from '../shared/Modal';
import Icon from '../shared/Icon';

// The therapist's exercises as big pictures, two in a row, grouped by body area,
// with search, filters, and Select → Select all → Delete.
// type: show only this type (the Add Exercise flow); otherwise a type filter is shown.
// onDelete(ids): deletes from the library; asked to confirm first.
// A library exercise can have more than one type (e.g. Strength and Stretching)
export const libTypes = x => (x.types && x.types.length ? x.types : [x.type]);

export default function LibraryGrid({ items, onPick, onDelete, type: fixedType, actionLabel = 'Add' }) {
  const [query, setQuery]     = useState('');
  const [typeSel, setType]    = useState('all');
  const [area, setArea]       = useState('all');
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked]   = useState(() => new Set());
  const [ask, setAsk]         = useState(null); // ids to delete, waiting for the confirm
  const [busy, setBusy]       = useState(false);

  const type = fixedType || typeSel;
  const ofType = useMemo(() => items.filter(x => type === 'all' || libTypes(x).includes(type)), [items, type]);

  const counts = useMemo(() => {
    const c = {};
    items.forEach(x => libTypes(x).forEach(t => { c[t] = (c[t] || 0) + 1; }));
    return c;
  }, [items]);
  const areas = useMemo(() => {
    const have = new Set(ofType.map(x => x.body_area).filter(Boolean));
    const known = BODY_AREAS.map(a => a.value).filter(v => have.has(v));
    return [...known, ...[...have].filter(v => !known.includes(v))];
  }, [ofType]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ofType.filter(x =>
      (area === 'all' || (x.body_area || '') === area) &&
      (!q || x.name.toLowerCase().includes(q) || (x.equipment || '').toLowerCase().includes(q))
    );
  }, [ofType, query, area]);

  // Sections by body area, in the usual order; exercises with no area last.
  const sections = useMemo(() => {
    if (!areas.length) return [{ key: '', title: '', list: shown }];
    const by = new Map();
    shown.forEach(x => { const k = x.body_area || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(x); });
    return [...areas, ''].filter(k => by.has(k)).map(k => ({ key: k, title: k ? bodyAreaLabel(k) : 'No body area', list: by.get(k) }));
  }, [shown, areas]);

  function toggle(id) {
    setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  const allShownPicked = shown.length > 0 && shown.every(x => picked.has(x.id));
  function pickAllShown() {
    setPicked(p => {
      const n = new Set(p);
      if (allShownPicked) shown.forEach(x => n.delete(x.id)); else shown.forEach(x => n.add(x.id));
      return n;
    });
  }
  function stopSelecting() { setSelecting(false); setPicked(new Set()); }

  async function confirmDelete() {
    const ids = ask; setAsk(null); setBusy(true);
    try { await onDelete(ids); setPicked(new Set()); setSelecting(false); }
    finally { setBusy(false); }
  }
  const nameOf = id => items.find(x => x.id === id)?.name || '';

  return (
    <div>
      <div className="lib-search">
        <Icon name="search" size={17} style={{ color: 'var(--gray-400)' }} />
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name or equipment" aria-label="Search the library" />
      </div>

      {!fixedType && (
        <div className="lib-chips" role="group" aria-label="Exercise type">
          <button className={`lib-chip${typeSel === 'all' ? ' on' : ''}`} aria-pressed={typeSel === 'all'} onClick={() => { setType('all'); setArea('all'); }}>All {items.length}</button>
          {Object.entries(TYPE_META).filter(([k]) => counts[k]).map(([k, m]) => (
            <button key={k} className={`lib-chip${typeSel === k ? ' on' : ''}`} aria-pressed={typeSel === k} onClick={() => { setType(k); setArea('all'); }}>
              <span className="plan-dot" style={{ background: m.ring }} />{m.label} {counts[k]}
            </button>
          ))}
        </div>
      )}
      {areas.length > 0 && (
        <div className="lib-chips" role="group" aria-label="Body area">
          <button className={`lib-chip sm${area === 'all' ? ' on' : ''}`} aria-pressed={area === 'all'} onClick={() => setArea('all')}>All areas</button>
          {areas.map(a => (
            <button key={a} className={`lib-chip sm${area === a ? ' on' : ''}`} aria-pressed={area === a} onClick={() => setArea(a)}>{bodyAreaLabel(a)}</button>
          ))}
        </div>
      )}

      {onDelete && shown.length > 0 && (
        <div className="lib-tools">
          {!selecting ? (
            <button type="button" className="lib-chip" onClick={() => setSelecting(true)}><Icon name="checkSquare" size={15} /> Select</button>
          ) : (
            <>
              <button type="button" className="lib-chip" onClick={pickAllShown}>{allShownPicked ? 'Clear all' : `Select all ${shown.length}`}</button>
              <span style={{ flex: 1 }} />
              <button type="button" className="lib-chip danger" disabled={!picked.size || busy} onClick={() => setAsk([...picked])}>
                <Icon name="trash" size={15} /> Delete {picked.size || ''}
              </button>
              <button type="button" className="lib-chip" onClick={stopSelecting}>Done</button>
            </>
          )}
        </div>
      )}

      {shown.length === 0 ? (
        <p className="lib-none">No exercises match.</p>
      ) : sections.map(sec => (
        <div key={sec.key || 'none'}>
          {sec.title && <div className="lib-sec">{sec.title} <span>{sec.list.length}</span></div>}
          <div className="lib-grid">
            {sec.list.map(x => {
              const xTypes = libTypes(x);
              const shownType = type !== 'all' && xTypes.includes(type) ? type : xTypes[0];
              const meta = TYPE_META[shownType] || TYPE_META.other;
              const typeLabel = xTypes.map(t => TYPE_META[t]?.label || t).join(' + ');
              const on = picked.has(x.id);
              return (
                <div key={x.id} className={`lib-cell${on ? ' on' : ''}`}>
                  <button type="button" className="lib-tile" aria-pressed={selecting ? on : undefined}
                    onClick={() => (selecting ? toggle(x.id) : onPick(x))}
                    aria-label={selecting ? `Select ${x.name}` : `${actionLabel} ${x.name}`}>
                    <span className="lib-pic">
                      {x.img_data
                        ? <img src={x.img_data} alt="" loading="lazy" crossOrigin={/\/api\/img\//.test(x.img_data) ? 'anonymous' : undefined}
                            style={x.img_split ? { objectPosition: '0% 50%' } : undefined} />
                        : <Icon name={meta.iconName} size={34} style={{ color: meta.color }} />}
                    </span>
                    <span className="lib-name">{x.name}</span>
                    <span className="lib-meta"><span className="plan-dot" style={{ background: meta.ring }} />{[typeLabel, x.equipment].filter(Boolean).join(' · ')}</span>
                  </button>
                  {selecting ? (
                    <span className={`lib-check${on ? ' on' : ''}`} aria-hidden="true">{on && <Icon name="check" size={16} />}</span>
                  ) : onDelete && (
                    <button type="button" className="lib-del" onClick={() => setAsk([x.id])} aria-label={`Delete ${x.name}`}>
                      <Icon name="trash" size={16} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {ask && (
        <ConfirmModal title="Delete from library"
          message={ask.length === 1
            ? `Delete "${nameOf(ask[0])}" from your library? Patients' plans keep it, and it won't be offered again from your plans.`
            : `Delete ${ask.length} exercises from your library? Patients' plans keep them, and they won't be offered again from your plans.`}
          onConfirm={confirmDelete} onClose={() => setAsk(null)} />
      )}
    </div>
  );
}
