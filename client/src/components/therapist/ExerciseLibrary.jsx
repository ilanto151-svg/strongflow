import { useCallback, useEffect, useState } from 'react';
import api from '../../utils/api';
import { TYPE_META, BODY_AREAS, isSetType } from '../../constants';
import { shrinkImageFile } from '../../utils/imageResize';
import Modal, { ConfirmModal } from '../shared/Modal';
import Icon from '../shared/Icon';
import Loading from '../shared/Loading';
import LibraryGrid, { libTypes } from './LibraryGrid';

const BLANK = { type: 'resistance', name: '', description: '', equipment: '', notes: '', link: '', img_data: '', img_split: false };

// The therapist's own exercises: picture, name, instructions, equipment and type.
// Numbers (sets, reps, weight…) are filled for each patient when an exercise is added to a day.
export default function ExerciseLibrary() {
  const [items, setItems]       = useState(null);
  const [failed, setFailed]     = useState(false);
  const [fromPlans, setFromPlans] = useState(0);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing]   = useState(null); // item or BLANK
  const [msg, setMsg]           = useState('');
  const [dups, setDups]         = useState([]);
  const [askDups, setAskDups]   = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    api.get('/library').then(r => setItems(r.data || [])).catch(() => setFailed(true));
    api.get('/library/from-plans').then(r => setFromPlans(r.data?.count || 0)).catch(() => setFromPlans(0));
    api.get('/library/duplicates').then(r => setDups(r.data || [])).catch(() => setDups([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function importFromPlans() {
    setImporting(true); setMsg('');
    try {
      const r = await api.post('/library/from-plans');
      setMsg(`Added ${r.data.added} exercise${r.data.added === 1 ? '' : 's'} from your plans.`);
      load();
    } catch { setMsg('Could not add them. Please try again.'); }
    finally { setImporting(false); }
  }

  async function deleteMany(ids) {
    setMsg('');
    try {
      const r = await api.post('/library/delete-many', { ids });
      setMsg(`Deleted ${r.data.removed} exercise${r.data.removed === 1 ? '' : 's'} from your library.`);
    } catch { setMsg('Could not delete. Please try again.'); }
    load();
  }

  async function notNow() {
    setMsg('');
    try { await api.post('/library/from-plans/dismiss'); setFromPlans(0); }
    catch { setMsg('Could not save that. Please try again.'); }
  }

  async function removeDups() {
    setAskDups(false); setMsg('');
    try {
      const r = await api.post('/library/remove-duplicates', { ids: dups.map(d => d.id) });
      setMsg(`Removed ${r.data.removed} repeat${r.data.removed === 1 ? '' : 's'}.`);
      load();
    } catch { setMsg('Could not remove them. Please try again.'); }
  }

  if (failed) return (
    <div className="empty">
      <div className="empty-icon"><Icon name="alert" size={30} /></div>
      <div className="empty-title">The library did not load</div>
      <button className="btn btn-ghost" onClick={load}>Try again</button>
    </div>
  );
  if (!items) return <Loading variant="cards" rows={4} label="Loading your library" />;

  return (
    <div style={{ maxWidth: 900 }}>
      <div className="today-head">
        <div className="sf-title">Library</div>
        <button className="btn btn-primary" onClick={() => setEditing({ ...BLANK })}>+ New exercise</button>
      </div>

      {fromPlans > 0 && (
        <div className="pwa-banner" style={{ marginBottom: 14 }}>
          <span className="pwa-icon"><Icon name="copy" size={20} /></span>
          <div className="pwa-text">
            <strong>{fromPlans} exercise{fromPlans === 1 ? '' : 's'} from your plans</strong>
            <div className="pwa-sub">Only ones with a picture, once each, without numbers</div>
          </div>
          <button className="btn btn-primary" onClick={importFromPlans} disabled={importing}>{importing ? 'Adding…' : 'Add them'}</button>
          <button className="pwa-close" aria-label="Not now" title="Not now" onClick={notNow} disabled={importing}><Icon name="close" size={16} /></button>
        </div>
      )}
      {dups.length > 0 && (
        <div className="pwa-banner" style={{ marginBottom: 14 }}>
          <span className="pwa-icon" style={{ color: 'var(--c-amber-text)' }}><Icon name="copy" size={20} /></span>
          <div className="pwa-text">
            <strong>{dups.length} repeat{dups.length === 1 ? '' : 's'} in your library</strong>
            <div className="pwa-sub">Same picture or same name as another exercise</div>
          </div>
          <button className="btn btn-ghost" onClick={() => setAskDups(true)}>Remove duplicates</button>
        </div>
      )}
      {msg && <p className="exc-meta" role="status" style={{ margin: '0 2px 12px' }}>{msg}</p>}

      {items.length === 0 ? (
        <div className="empty">
          <div className="empty-icon"><Icon name="library" size={30} /></div>
          <div className="empty-title">Your library is empty</div>
          <div>Tap + New exercise to add a picture, name, instructions and equipment. Exercises you add to a patient's day are saved here too.</div>
        </div>
      ) : (
        <LibraryGrid items={items} onPick={x => setEditing({ ...x })} onDelete={deleteMany} actionLabel="Edit" />
      )}

      {askDups && (
        <ConfirmModal title="Remove duplicates" confirmLabel="Remove"
          message={`Remove ${dups.length} repeat${dups.length === 1 ? '' : 's'}: ${dups.slice(0, 6).map(d => d.name).join(', ')}${dups.length > 6 ? '…' : ''}? The first one of each stays, and patients' plans keep theirs.`}
          onConfirm={removeDups} onClose={() => setAskDups(false)} />
      )}
      {editing && (
        <LibraryItemForm item={editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }} />
      )}
    </div>
  );
}

function LibraryItemForm({ item, onClose, onSaved }) {
  const isNew = !item.id;
  const [f, setF] = useState(item);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [askDelete, setAskDelete] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const types = libTypes(f);
  // Tap to add or take off a type; at least one stays. The first is the main one.
  function toggleType(k) {
    const next = types.includes(k) ? types.filter(t => t !== k) : [...types, k];
    if (!next.length) return;
    setF(x => ({ ...x, type: next[0], types: next }));
  }

  async function pickImage(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const b64 = await shrinkImageFile(file);
    setF(x => ({ ...x, img_data: b64 }));
  }

  async function save() {
    if (!f.name.trim()) return setErr('Please write an exercise name.');
    setBusy(true); setErr('');
    try {
      if (isNew) await api.post('/library', f); else await api.put(`/library/${f.id}`, f);
      onSaved();
    } catch (e2) { setErr(e2.response?.data?.error || 'Could not save. Please try again.'); setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    try { await api.delete(`/library/${f.id}`); onSaved(); }
    catch { setErr('Could not delete. Please try again.'); setBusy(false); setAskDelete(false); }
  }

  const footer = (
    <>
      {!isNew && <button className="btn btn-ghost" style={{ color: 'var(--c-red-text)', marginInlineEnd: 'auto' }} onClick={() => setAskDelete(true)} disabled={busy}>Delete</button>}
      <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    </>
  );

  return (
    <Modal title={isNew ? 'New library exercise' : 'Library exercise'} onClose={onClose} footer={footer}>
      <label className="form-label">Type <span style={{ fontWeight: 400 }}>(one or more)</span></label>
      <div className="lib-chips" role="group" aria-label="Type">
        {Object.entries(TYPE_META).map(([k, m]) => {
          const on = types.includes(k);
          return (
            <button key={k} type="button" className={`lib-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleType(k)}>
              <span className="plan-dot" style={{ background: m.ring }} />{m.label}
            </button>
          );
        })}
      </div>
      <div className="form-row">
        <label className="form-label">Exercise Name *</label>
        <input className="form-input" value={f.name} onChange={e => set('name', e.target.value)} />
      </div>
      <div className="form-row">
        <label className="form-label">Description</label>
        <input className="form-input" value={f.description || ''} onChange={e => set('description', e.target.value)} placeholder="Brief instructions..." />
      </div>
      <div className="form-row">
        <label className="form-label">Equipment</label>
        <input className="form-input" value={f.equipment || ''} onChange={e => set('equipment', e.target.value)} />
      </div>
      {types.some(isSetType) && (
        <div className="form-row">
          <label className="form-label">Body area</label>
          <select className="form-input" value={f.body_area || ''} onChange={e => set('body_area', e.target.value)}>
            <option value="">Select area</option>
            {BODY_AREAS.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </div>
      )}
      <div className="form-row">
        <label className="form-label">Notes</label>
        <textarea className="form-input" rows={2} value={f.notes || ''} onChange={e => set('notes', e.target.value)} />
      </div>
      <div className="form-row">
        <label className="form-label">Picture</label>
        {f.img_data && (
          <img src={f.img_data} alt="" crossOrigin={/\/api\/img\//.test(f.img_data) ? 'anonymous' : undefined}
            style={{ maxHeight: 160, maxWidth: '100%', borderRadius: 12, display: 'block', marginBottom: 8 }} />
        )}
        <input type="file" accept="image/*" onChange={pickImage} />
        {f.img_data && (
          <>
            <label className="sp-check" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={!!f.img_split} onChange={e => set('img_split', e.target.checked)} />
              <span>Start &amp; end in one picture</span>
            </label>
            <button type="button" className="link-btn danger" style={{ fontSize: 13 }} onClick={() => setF(x => ({ ...x, img_data: '', img_split: false }))}>Remove picture</button>
          </>
        )}
      </div>
      <p className="exc-meta">Changes here don't change exercises already in patients' plans.</p>
      {err && <div className="form-error" role="alert">{err}</div>}
      {askDelete && (
        <ConfirmModal title="Delete from library" message={`Delete "${f.name}" from your library? Patients' plans keep it.`}
          onConfirm={remove} onClose={() => setAskDelete(false)} />
      )}
    </Modal>
  );
}
