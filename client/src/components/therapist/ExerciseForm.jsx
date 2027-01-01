import { useEffect, useState } from 'react';
import SplitPhoto from '../shared/SplitPhoto';
import { TYPE_META, RPE, INTENSITY_OPTIONS, BODY_AREAS, isSetType } from '../../constants';
import api from '../../utils/api';
import LibraryGrid, { libTypes } from './LibraryGrid';
import Icon from '../shared/Icon';
import { uid } from '../../utils/calendar';
import { shrinkImageFile } from '../../utils/imageResize';

const BLANK_RES = {
  type: 'resistance',
  name: '',
  image: '',
  description: '',
  equipment: '',
  sets: '',
  reps: '',
  weight: '',
  rest: '',
  duration: '',
  body_area: ''
};
const BLANK_AER = { type: 'aerobic',    name: '', image: '', description: '', equipment: '', duration: '', notes: '', img_data: '', img_url: '', link: '', intervals: [], aerobic_equipment: null };
const BLANK_OTH = { type: 'other',      name: '', image: '', description: '', equipment: '', duration: '', notes: '', img_data: '', img_url: '', link: '', aerobic_equipment: null };

const AEROBIC_EQUIPMENT_OPTIONS = ['Treadmill', 'Bike (stationary)', 'Elliptical', 'Stairs / StepMill', 'Outdoor'];
const INCLINE_EQUIPMENT = new Set(['Treadmill', 'Bike (stationary)', 'Elliptical']);

function parseAerobicEquipment(raw) {
  if (!raw) return { selected: [], other: '', incline: '' };
  try { return { selected: [], other: '', incline: '', ...JSON.parse(raw) }; } catch { return { selected: [], other: '', incline: '' }; }
}
function serializeAerobicEquipment(obj) {
  if (!obj.selected.length && !obj.other && !obj.incline) return null;
  return JSON.stringify(obj);
}

function blankFor(t) {
  if (isSetType(t)) return { ...BLANK_RES, type: t };
  if (t === 'aerobic') return { ...BLANK_AER, intervals: [] };
  return { ...BLANK_OTH };
}

export default function ExerciseForm({ initial, onSave, onClose }) {
  const editing = !!initial;
  const [tab, setTab] = useState(initial?.type || 'resistance');
  // Adding: first the type, then the library of that type (when it has some), or the form.
  const [mode, setMode] = useState(editing ? 'custom' : 'type');
  const [libLoaded, setLibLoaded] = useState(false);
  const [library, setLibrary] = useState([]);
  const [fromLibrary, setFromLibrary] = useState(false);
  const [saveToLib, setSaveToLib] = useState(true);

  useEffect(() => {
    if (editing) return;
    let gone = false;
    api.get('/library')
      .then(r => { if (!gone) setLibrary(r.data || []); })
      .catch(() => {})
      .finally(() => { if (!gone) setLibLoaded(true); });
    return () => { gone = true; };
  }, [editing]);

  // Picture, name, instructions and equipment come from the library; every number stays empty.
  function pickFromLibrary(x) {
    // Added as the type chosen first (an exercise can be in more than one type)
    const t = libTypes(x).includes(tab) ? tab : x.type;
    setTab(t);
    setForm({
      ...blankFor(t),
      name: x.name, description: x.description || '', equipment: x.equipment || '', notes: x.notes || '',
      link: x.link || '', body_area: x.body_area || '', aerobic_equipment: x.aerobic_equipment || null,
      img_data: x.img_data || '', img_url: '', img_split: !!x.img_split,
      ...(t === 'aerobic' ? { intervals: [] } : {}),
    });
    setAerEquip(parseAerobicEquipment(x.aerobic_equipment));
    setProgressive(false);
    setFromLibrary(true);
    setMode('custom');
  }

  const libOfType = library.filter(x => libTypes(x).includes(tab));

  function chooseType(t) {
    setTab(t);
    setForm(blankFor(t));
    setProgressive(false);
    setAerEquip({ selected: [], other: '', incline: '' });
    setFromLibrary(false);
    setMode(library.some(x => libTypes(x).includes(t)) ? 'library' : 'custom');
  }

  async function deleteFromLibrary(ids) {
    await api.post('/library/delete-many', { ids });
    setLibrary(l => l.filter(x => !ids.includes(x.id)));
  }

  function startNew() {
    setForm(blankFor(tab));
    setAerEquip({ selected: [], other: '', incline: '' });
    setFromLibrary(false);
    setMode('custom');
  }

  // Parse set_overrides from initial if editing
  const initialOverrides = (() => {
    if (!initial?.set_overrides) return [];
    try { return JSON.parse(initial.set_overrides); } catch { return []; }
  })();

  const [form, setForm] = useState(
    initial
      ? { ...initial, intervals: initial.intervals ? JSON.parse(initial.intervals) : [], set_overrides: initialOverrides }
      : blankFor(tab)
  );
  const [progressive, setProgressive] = useState(initialOverrides.length > 0);
  const [imgLoading, setImgLoading] = useState(false);

  // Aerobic equipment state (parsed from form.aerobic_equipment JSON)
  const [aerEquip, setAerEquip] = useState(() => parseAerobicEquipment(initial?.aerobic_equipment));

  function toggleAerEquip(option) {
    setAerEquip(prev => {
      const already = prev.selected.includes(option);
      return { ...prev, selected: already ? prev.selected.filter(x => x !== option) : [...prev.selected, option] };
    });
  }

  function set(k, v) {
    if (k === 'name') setErr('');
    setForm(f => {
      const next = { ...f, [k]: v };
      if (k === 'sets' && progressive) {
        const n = Math.max(0, parseInt(v) || 0);
        const arr = [...(f.set_overrides || [])];
        while (arr.length < n) arr.push({ reps: f.reps || '', weight: f.weight || '' });
        next.set_overrides = arr.slice(0, n);
      }
      return next;
    });
  }

  function toggleProgressive(on) {
    setProgressive(on);
    setForm(f => {
      if (on) {
        // With no Sets value yet, start with 3 sets so the per-set table opens right away
        const n = Math.max(0, parseInt(f.sets) || 0) || 3;
        return {
          ...f,
          sets: String(n),
          set_overrides: Array.from({ length: n }, () => ({ reps: f.reps || '', weight: f.weight || '' })),
        };
      }
      return { ...f, set_overrides: [] };
    });
  }

  function setOverrideField(i, field, v) {
    setForm(f => {
      const arr = [...(f.set_overrides || [])];
      arr[i] = { ...arr[i], [field]: v };
      return { ...f, set_overrides: arr };
    });
  }

  async function handleImg(e) {
    const file = e.target.files[0];
    if (!file) return;
    setImgLoading(true);
    try {
      const b64 = await shrinkImageFile(file);
      setForm(f => ({ ...f, img_data: b64, img_url: '' }));
    } finally {
      setImgLoading(false);
      e.target.value = '';
    }
  }

  function handleRemoveImage(e) {
    e.preventDefault();
    e.stopPropagation();
    setForm(f => ({ ...f, img_data: '', img_url: '', img_split: false }));
  }

  function addInterval() {
    set('intervals', [...(form.intervals || []), { id: uid(), intensity: 'moderate', duration: '', rpe: '', target_hr: '', speed: '', equipment: '', incline: '', description: '' }]);
  }

  function setInterval(id, k, v) {
    set('intervals', form.intervals.map(i => (i.id === id ? { ...i, [k]: v } : i)));
  }

  function delInterval(id) {
    set('intervals', form.intervals.filter(i => i.id !== id));
  }

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  async function handleSave() {
    if (saving) return;
    if (!form.name?.trim()) return setErr('Please write or choose an exercise name.');
    setErr('');
    const overrides = tab === 'resistance' && progressive && (form.set_overrides || []).length > 0
      ? form.set_overrides
      : [];
    const saved = {
      ...form,
      type: tab,
      rpe: (form.rpe !== '' && form.rpe != null) ? form.rpe : null,
      intervals: form.intervals ? JSON.stringify(form.intervals) : '[]',
      set_overrides: overrides.length > 0 ? JSON.stringify(overrides) : null,
      aerobic_equipment: (tab === 'aerobic' || tab === 'other') ? serializeAerobicEquipment(aerEquip) : null,
    };
    setSaving(true);
    try {
      await onSave(saved);
      // A new exercise also goes to the library (picture and words only, no numbers).
      if (!editing && !fromLibrary && saveToLib) {
        api.post('/library', {
          type: tab, name: form.name, description: form.description, equipment: form.equipment, notes: form.notes,
          link: form.link, body_area: form.body_area, aerobic_equipment: saved.aerobic_equipment,
          img_data: form.img_data, img_split: form.img_split,
        }).catch(() => {});
      }
    } finally { setSaving(false); }
  }

  if (mode === 'type') return (
    <div>
      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 12 }}>What kind of exercise?</div>
      <div className="type-pick">
        {Object.entries(TYPE_META).map(([k, m]) => (
          <button key={k} type="button" onClick={() => chooseType(k)} disabled={!libLoaded}>
            <span className="tp-icon" style={{ color: m.color }}><Icon name={m.iconName} size={22} /></span>
            {m.label}
          </button>
        ))}
      </div>
      {!libLoaded && <p className="exc-meta" style={{ marginTop: 10 }}>Loading your library…</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 16 }}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );

  if (mode === 'library') return (
    <div>
      <div className="lib-head">
        <button type="button" className="link-btn" onClick={() => setMode('type')}>← Type</button>
        <div style={{ flex: 1, fontWeight: 700, fontSize: 16 }}>{TYPE_META[tab]?.label}</div>
        <button type="button" className="btn btn-primary" onClick={startNew}>+ New exercise</button>
      </div>
      <LibraryGrid items={libOfType} type={tab} onPick={pickFromLibrary} onDelete={deleteFromLibrary} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 16 }}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );

  return (
    <div>

      <div style={{ padding: editing ? 0 : '18px 0 0' }}>
        {(mode === 'custom' || editing) && (
          <div>
            {!editing && (
              <button
                type="button"
                className="link-btn"
                style={{ marginBottom: 12 }}
                onClick={() => { setFromLibrary(false); setMode(libOfType.length ? 'library' : 'type'); }}
              >
                {libOfType.length ? `← Back to ${TYPE_META[tab]?.label} library` : '← Change type'}
              </button>
            )}
            {!editing && !fromLibrary && (
              <div className="exc-meta" style={{ marginBottom: 10 }}>New {TYPE_META[tab]?.label} exercise</div>
            )}
            {fromLibrary && (
              <div className="exc-meta" style={{ marginBottom: 10 }}>
                From your library. Fill in the numbers for this patient.
              </div>
            )}

            <div className="form-row">
              <label className="form-label">Exercise Name *</label>
              <input
                className="form-input"
                value={form.name || ''}
                onChange={e => set('name', e.target.value)}
                placeholder="e.g. Wall Push-ups"
              />
            </div>

            <div className="form-row">
              <label className="form-label">Description</label>
              <input
                className="form-input"
                value={form.description || ''}
                onChange={e => set('description', e.target.value)}
                placeholder="Brief instructions..."
              />
            </div>

            <div className="form-row">
              <label className="form-label">Equipment</label>
              <input
                className="form-input"
                value={form.equipment || ''}
                onChange={e => set('equipment', e.target.value)}
                placeholder="e.g. Resistance band"
              />
            </div>

            {isSetType(tab) && (
              <>
                <div className="ex-grid" style={{ marginBottom: 8 }}>
                  <div className="form-row">
                    <label className="form-label">Sets</label>
                    <input
                      className="form-input"
                      type="number"
                      min="1"
                      value={form.sets || ''}
                      onChange={e => set('sets', e.target.value)}
                    />
                  </div>

                  <div className="form-row">
                    <label className="form-label">Reps{progressive ? ' (default)' : ''}</label>
                    <input
                      className="form-input"
                      type="number"
                      min="1"
                      value={form.reps || ''}
                      onChange={e => set('reps', e.target.value)}
                    />
                  </div>

                  {tab === 'resistance' && (
                  <div className="form-row">
                    <label className="form-label">Weight{progressive ? ' (default)' : ''}</label>
                    <input
                      className="form-input"
                      value={form.weight || ''}
                      onChange={e => set('weight', e.target.value)}
                      placeholder="kg / lb"
                    />
                  </div>
                  )}

                  <div className="form-row">
                    <label className="form-label">Rest</label>
                    <input
                      className="form-input"
                      value={form.rest || ''}
                      onChange={e => set('rest', e.target.value)}
                      placeholder="e.g. 60s"
                    />
                  </div>

                  <div className="form-row">
                    <label className="form-label">{tab === 'resistance' ? 'Work time' : 'Hold time'}</label>
                    <input
                      className="form-input"
                      value={form.duration || ''}
                      onChange={e => set('duration', e.target.value)}
                      placeholder={tab === 'resistance' ? 'e.g. 40s (instead of reps)' : 'e.g. 30s'}
                    />
                  </div>

                  <div className="form-row">
                    <label className="form-label">Body area</label>
                    <select
                      className="form-input"
                      value={form.body_area || ''}
                      onChange={e => set('body_area', e.target.value)}
                    >
                      <option value="">Select area</option>
                      {BODY_AREAS.map(area => (
                        <option key={area.value} value={area.value}>{area.label}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Progressive sets toggle (strength only) */}
                {tab === 'resistance' && <div style={{ marginBottom: 12 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={progressive}
                      onChange={e => toggleProgressive(e.target.checked)}
                      style={{ width: 15, height: 15, accentColor: 'var(--c-cyan)' }}
                    />
                    <span style={{ fontWeight: 600, color: 'var(--gray-700)' }}>
                      Progressive sets (different reps / weight per set)
                    </span>
                  </label>
                </div>}

                {/* Per-set table */}
                {progressive && (form.set_overrides || []).length > 0 && (
                  <div style={{ marginBottom: 12, background: 'var(--c-surface-2)', border: '1px solid var(--c-line)', borderRadius: 8, padding: '10px 12px' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-500)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.4 }}>
                      Per-set prescription
                    </div>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr>
                          <th style={{ width: 40, textAlign: 'left', fontSize: 12, color: 'var(--gray-500)', paddingBottom: 6, fontWeight: 600 }}>Set</th>
                          <th style={{ textAlign: 'left', fontSize: 12, color: 'var(--gray-500)', paddingBottom: 6, fontWeight: 600 }}>Reps</th>
                          <th style={{ textAlign: 'left', fontSize: 12, color: 'var(--gray-500)', paddingBottom: 6, fontWeight: 600 }}>Weight</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(form.set_overrides || []).map((s, i) => (
                          <tr key={i}>
                            <td style={{ paddingBottom: 6, paddingRight: 8, fontSize: 13, fontWeight: 700, color: 'var(--gray-600)' }}>
                              {i + 1}
                            </td>
                            <td style={{ paddingBottom: 6, paddingRight: 8 }}>
                              <input
                                className="form-input"
                                type="number"
                                min="1"
                                value={s.reps}
                                onChange={e => setOverrideField(i, 'reps', e.target.value)}
                                placeholder={form.reps || '—'}
                                style={{ width: 80 }}
                              />
                            </td>
                            <td style={{ paddingBottom: 6 }}>
                              <input
                                className="form-input"
                                value={s.weight}
                                onChange={e => setOverrideField(i, 'weight', e.target.value)}
                                placeholder={form.weight || 'kg / lb'}
                                style={{ width: 100 }}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {progressive && (form.set_overrides || []).length === 0 && (
                  <p style={{ fontSize: 12, color: 'var(--gray-400)', marginBottom: 12 }}>
                    Enter a Sets value above to configure per-set reps and weight.
                  </p>
                )}
              </>
            )}

            {(tab === 'aerobic' || tab === 'other') && (
              <div className="ex-grid" style={{ marginBottom: 8 }}>
                <div className="form-row">
                  <label className="form-label">Duration</label>
                  <input
                    className="form-input"
                    value={form.duration || ''}
                    onChange={e => set('duration', e.target.value)}
                    placeholder="e.g. 20 min"
                  />
                </div>
                <div className="form-row">
                  <label className="form-label">Distance</label>
                  <input
                    className="form-input"
                    value={form.distance || ''}
                    onChange={e => set('distance', e.target.value)}
                    placeholder="e.g. 5 km"
                  />
                </div>
                <div className="form-row">
                  <label className="form-label">Speed / Intensity</label>
                  <input
                    className="form-input"
                    value={form.speed || ''}
                    onChange={e => set('speed', e.target.value)}
                    placeholder="e.g. 8 km/h"
                  />
                </div>
              </div>
            )}

            {tab === 'aerobic' && (
              <div className="form-row">
                <label className="form-label">Intervals</label>
                <div style={{ overflowX: 'auto' }}>
                  <table className="interval-table iv-edit">
                    <thead>
                      <tr>
                        <th style={{ width: 28 }}>#</th>
                        <th style={{ width: 100 }}>Intensity</th>
                        <th style={{ width: 80 }}>Duration</th>
                        <th style={{ width: 60 }}>RPE</th>
                        <th style={{ width: 100 }}>Heart Rate</th>
                        <th style={{ width: 120 }}>Equipment</th>
                        <th style={{ width: 110 }}>Incline/Resistance</th>
                        <th style={{ width: 90 }}>Speed/Pace</th>
                        <th style={{ width: 120 }}>Description</th>
                        <th style={{ width: 32 }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {(form.intervals || []).map((row, idx) => {
                        const eq = row.equipment || '';
                        const inclinePlaceholder = eq === 'Treadmill' ? 'e.g. 5%'
                          : (eq === 'Bike (stationary)' || eq === 'Elliptical') ? 'e.g. level 3'
                          : 'e.g. steep';
                        return (
                          <tr key={row.id}>
                            <td className="iv-num" data-label={`Interval ${idx + 1}`}><span>{idx + 1}</span></td>
                            <td data-label="Intensity">
                              <select
                                value={row.intensity || ''}
                                onChange={e => setInterval(row.id, 'intensity', e.target.value)}
                              >
                                <option value="">—</option>
                                {INTENSITY_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                              </select>
                            </td>
                            <td data-label="Duration">
                              <input
                                type="text"
                                value={row.duration || ''}
                                onChange={e => setInterval(row.id, 'duration', e.target.value)}
                                placeholder="e.g. 2 min"
                              />
                            </td>
                            <td data-label="RPE">
                              <input
                                type="number"
                                min="1"
                                max="10"
                                value={row.rpe || ''}
                                onChange={e => setInterval(row.id, 'rpe', e.target.value)}
                                placeholder="1-10"
                                className="iv-rpe"
                              />
                            </td>
                            <td data-label="Heart Rate">
                              <input
                                type="text"
                                value={row.target_hr || ''}
                                onChange={e => setInterval(row.id, 'target_hr', e.target.value)}
                                placeholder="e.g. 120–140"
                              />
                            </td>
                            <td data-label="Equipment">
                              <select
                                value={eq}
                                onChange={e => setInterval(row.id, 'equipment', e.target.value)}
                              >
                                <option value="">—</option>
                                {['Treadmill', 'Bike (stationary)', 'Elliptical', 'Stairs / StepMill', 'Outdoor', 'Other'].map(o => (
                                  <option key={o} value={o}>{o}</option>
                                ))}
                              </select>
                            </td>
                            <td data-label="Incline/Resistance">
                              <input
                                type="text"
                                value={row.incline || ''}
                                onChange={e => setInterval(row.id, 'incline', e.target.value)}
                                placeholder={inclinePlaceholder}
                              />
                            </td>
                            <td data-label="Speed/Pace">
                              <input
                                type="text"
                                value={row.speed || ''}
                                onChange={e => setInterval(row.id, 'speed', e.target.value)}
                                placeholder="e.g. 8 km/h"
                              />
                            </td>
                            <td data-label="Description" className="iv-desc">
                              <input
                                type="text"
                                value={row.description || ''}
                                onChange={e => setInterval(row.id, 'description', e.target.value)}
                                placeholder="e.g. warm up"
                              />
                            </td>
                            <td className="iv-del">
                              <button type="button" className="int-del-btn" onClick={() => delInterval(row.id)} aria-label={`Delete interval ${idx + 1}`}>✕</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="add-interval-btn" onClick={addInterval}>
                  + Add interval
                </button>
              </div>
            )}

            <div className="form-row">
              <label className="form-label">Notes</label>
              <textarea
                className="form-input"
                rows={2}
                value={form.notes || ''}
                onChange={e => set('notes', e.target.value)}
                placeholder="Any additional notes..."
              />
            </div>

            <div className="form-row">
              <label className="form-label">Reference Link</label>
              <input
                className="form-input"
                type="url"
                value={form.link || ''}
                onChange={e => set('link', e.target.value)}
                placeholder="https://..."
              />
            </div>

            <div className="form-row">
              <label className="form-label">Image</label>

              <input
                type="file"
                accept="image/*"
                onChange={handleImg}
                style={{ display: 'block', marginBottom: 10 }}
              />

              {form.img_data && (
                <div style={{ marginBottom: 8 }}>
                  <img
                    crossOrigin={/\/api\/img\//.test(form.img_data || '') ? 'anonymous' : undefined}
                    src={form.img_data}
                    alt="exercise preview"
                    style={{ maxHeight: 120, borderRadius: 8, display: 'block', marginBottom: 4 }}
                  />
                </div>
              )}

              {form.img_data && (
                <label className="sp-check">
                  <input type="checkbox" checked={!!form.img_split}
                    onChange={e => set('img_split', e.target.checked)} />
                  <span>
                    Start &amp; end in one picture
                    <small>Left half is the start, right half is the end. The patient can play them in turn.</small>
                  </span>
                </label>
              )}
              {form.img_data && form.img_split && (
                <SplitPhoto small src={form.img_data} alt={form.name}
                  crossOrigin={/\/api\/img\//.test(form.img_data || '') ? 'anonymous' : undefined} />
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'var(--gray-500)' }}>
                  {imgLoading ? 'Loading…' : form.img_data ? 'Image selected' : 'No file chosen'}
                </span>

                {form.img_data && (
                  <button
                    type="button"
                    className="link-btn danger"
                    style={{ fontSize: 12 }}
                    onClick={handleRemoveImage}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {!editing && !fromLibrary && (
        <label className="lib-save">
          <input type="checkbox" checked={saveToLib} onChange={e => setSaveToLib(e.target.checked)} />
          Also save to my library (picture and words, no numbers)
        </label>
      )}
      {(mode === 'custom' || editing) && err && <div className="form-error" role="alert">{err}</div>}
      {(mode === 'custom' || editing) && (
        <div
          style={{
            display: 'flex',
            gap: 10,
            justifyContent: 'flex-end',
            paddingTop: 16,
            borderTop: '1px solid var(--gray-200)',
            marginTop: 8,
          }}
        >
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : editing ? 'Save Changes' : 'Add Exercise'}
          </button>
        </div>
      )}
    </div>
  );
}
