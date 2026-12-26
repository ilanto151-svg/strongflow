// GET /api/img/:hash -> one exercise photo. Public on purpose: the address is the
// photo's own SHA-256, so only someone who was sent the plan knows it.
const router = require('express').Router();
const { pool } = require('../pg');

router.get('/:hash', async (req, res) => {
  const hash = String(req.params.hash || '');
  if (!/^[a-f0-9]{64}$/.test(hash)) return res.status(404).end();
  try {
    const { rows } = await pool.query('SELECT img_data FROM exercises WHERE img_hash = $1 LIMIT 1', [hash]);
    const data = rows[0]?.img_data || '';
    const m = data.match(/^data:([a-z0-9.+/-]+);base64,(.*)$/is);
    if (!m) return res.status(404).end();
    res.set('Content-Type', m[1]);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(Buffer.from(m[2], 'base64'));
  } catch (err) {
    console.error('[img] failed:', err.message);
    res.status(500).end();
  }
});

module.exports = router;
