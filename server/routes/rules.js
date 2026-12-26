// server/routes/rules.js
// Global Rules kept on the server (they used to live only in one browser).
// One row per patient with three JSON texts, the same shapes the browser used:
//   rules      -> { scopes: { "<scope>": { ...rule } } }
//   autofilled -> [instance_id, ...]   exercises filled by a rule
//   overridden -> [instance_id, ...]   of those, ones edited by hand afterwards
const router = require('express').Router();
const { pool } = require('../pg');
const { authTherapist } = require('../middleware/auth');

const FIELDS = ['rules', 'autofilled', 'overridden'];
const MAX_CHARS = 2 * 1024 * 1024;

async function ensureTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS patient_rule_store (
      patient_id TEXT PRIMARY KEY,
      rules TEXT,
      autofilled TEXT,
      overridden TEXT,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
}
const ready = ensureTable().catch(err => console.error('[rules] table setup failed:', err.message));

async function canAccess(therapistId, patientId) {
  const { rows } = await pool.query(
    'SELECT id FROM patients WHERE id = $1 AND therapist_id = $2 LIMIT 1',
    [patientId, therapistId]
  );
  return rows.length > 0;
}

function parseOr(text, fallback) {
  if (text == null) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

// GET /rules/:pid -> { exists, rules, autofilled, overridden }
router.get('/:pid', authTherapist, async (req, res) => {
  try {
    await ready;
    if (!(await canAccess(req.user.id, req.params.pid))) return res.status(403).json({ error: 'Forbidden' });
    const { rows } = await pool.query('SELECT * FROM patient_rule_store WHERE patient_id = $1', [req.params.pid]);
    const r = rows[0];
    if (!r) return res.json({ exists: false });
    res.json({
      exists: true,
      rules: parseOr(r.rules, {}),
      autofilled: parseOr(r.autofilled, []),
      overridden: parseOr(r.overridden, []),
    });
  } catch (err) {
    console.error('[rules] get failed:', err.message);
    res.status(500).json({ error: 'Failed to load rules' });
  }
});

// PUT /rules/:pid  body: any of { rules, autofilled, overridden }. Fields not sent stay as they are.
router.put('/:pid', authTherapist, async (req, res) => {
  try {
    await ready;
    if (!(await canAccess(req.user.id, req.params.pid))) return res.status(403).json({ error: 'Forbidden' });
    const b = req.body || {};
    const vals = {};
    for (const f of FIELDS) {
      if (b[f] === undefined) continue;
      const ok = f === 'rules' ? (b[f] && typeof b[f] === 'object' && !Array.isArray(b[f])) : Array.isArray(b[f]);
      if (!ok) return res.status(400).json({ error: `Bad ${f}` });
      const text = JSON.stringify(b[f]);
      if (text.length > MAX_CHARS) return res.status(413).json({ error: `${f} too large` });
      vals[f] = text;
    }
    if (!Object.keys(vals).length) return res.status(400).json({ error: 'Nothing to save' });

    await pool.query(
      `INSERT INTO patient_rule_store (patient_id, rules, autofilled, overridden, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (patient_id) DO UPDATE SET
         rules      = COALESCE($2, patient_rule_store.rules),
         autofilled = COALESCE($3, patient_rule_store.autofilled),
         overridden = COALESCE($4, patient_rule_store.overridden),
         updated_at = NOW()`,
      [req.params.pid, vals.rules ?? null, vals.autofilled ?? null, vals.overridden ?? null]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('[rules] save failed:', err.message);
    res.status(500).json({ error: 'Failed to save rules' });
  }
});

module.exports = router;
