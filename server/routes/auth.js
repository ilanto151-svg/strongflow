// server/routes/auth.js
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('../pg');
const { JWT_SECRET, authAny } = require('../middleware/auth');
const {
  therapistLoginLimiter,
  resetLimiter,
  patientLoginLimiter,
} = require('../middleware/security');
const { sendEmail, isEmailConfigured } = require('../services/notifications');

// Show only the start of the email on the public sign-in screen, e.g. "il***@tlvmc.gov.il".
function maskEmail(email) {
  const [user, domain] = String(email || '').split('@');
  if (!user || !domain) return '';
  return user.slice(0, 2) + '***@' + domain;
}

function sameToken(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const sign = (payload) => jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });

function normalizePhoneForms(input) {
  const digits = String(input || '').replace(/\D/g, '');
  if (!digits) return [];

  const forms = new Set();
  forms.add(digits);

  // Israeli local -> international
  if (digits.startsWith('0') && digits.length >= 9) {
    forms.add('972' + digits.slice(1));
  }

  // Israeli international -> local
  if (digits.startsWith('972') && digits.length >= 11) {
    forms.add('0' + digits.slice(3));
  }

  return Array.from(forms);
}

// ── Therapist: first-time setup ──────────────────────────────────────────────
router.post('/therapist/setup', therapistLoginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'email and password required' });
    }

    const existingResult = await pool.query(
      'SELECT id FROM therapists LIMIT 1'
    );
    const existing = existingResult.rows[0];

    if (existing) {
      return res.status(400).json({ error: 'Account already set up' });
    }

    const hash = bcrypt.hashSync(password, 10);

    await pool.query(
      'INSERT INTO therapists (id, email, password) VALUES ($1, $2, $3)',
      ['t1', email, hash]
    );

    const therapistResult = await pool.query(
      'SELECT * FROM therapists WHERE id = $1',
      ['t1']
    );
    const t = therapistResult.rows[0];

    res.json({
      token: sign({ id: t.id, name: t.name, role: 'therapist' }),
      name: t.name
    });
  } catch (err) {
    console.error('therapist setup error:', err);
    res.status(500).json({ error: 'Setup failed' });
  }
});

// ── Therapist: check if setup done ──────────────────────────────────────────
router.get('/therapist/status', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, email FROM therapists LIMIT 1'
    );
    const t = result.rows[0];

    res.json({
      isSetup: !!t,
      email: maskEmail(t?.email)
    });
  } catch (err) {
    console.error('therapist status error:', err);
    res.status(500).json({ error: 'Failed to check therapist status' });
  }
});

// ── Therapist: login ─────────────────────────────────────────────────────────
router.post('/therapist/login', therapistLoginLimiter, async (req, res) => {
  try {
    const { password } = req.body;

    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'password required' });
    }

    const result = await pool.query(
      'SELECT * FROM therapists LIMIT 1'
    );
    const t = result.rows[0];

    if (!t) {
      return res.status(404).json({ error: 'No account found' });
    }

    if (!bcrypt.compareSync(password, t.password)) {
      return res.status(401).json({ error: 'Incorrect password' });
    }

    res.json({
      token: sign({ id: t.id, name: t.name, role: 'therapist' }),
      name: t.name
    });
  } catch (err) {
    console.error('therapist login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// ── Therapist: forgot password (emails a reset link) ─────────────────────────
// The reset link is sent ONLY by email from the server. It is never returned to the
// browser, so a stranger pressing "Forgot password" cannot take over the account.
// Needs EMAIL_HOST / EMAIL_USER / EMAIL_PASS and CLIENT_URL on the server.
router.post('/therapist/forgot', resetLimiter, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM therapists LIMIT 1'
    );
    const t = result.rows[0];

    if (!t || !t.email) {
      return res.status(404).json({ error: 'No email on file' });
    }

    const appUrl = String(process.env.CLIENT_URL || '').replace(/\/+$/, '');
    if (!isEmailConfigured() || !appUrl) {
      console.warn('[password reset] requested, but email sending or CLIENT_URL is not set up');
      return res.status(503).json({
        error: 'Password reset by email is not set up yet. Please contact your administrator.'
      });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const exp = Date.now() + 3600000; // 1 hour

    await pool.query(
      'UPDATE therapists SET reset_token = $1, reset_exp = $2 WHERE id = $3',
      [token, String(exp), t.id]
    );

    const resetUrl = `${appUrl}/?reset=${token}`;
    const body = `Hi,\n\nYou requested a password reset for your StrongFlow therapist account.\n\nClick the link below to set a new password (valid for 1 hour):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.\n\n— StrongFlow`;
    const sent = await sendEmail(t.email, 'StrongFlow — Password Reset', body, 'therapist');

    if (!sent.ok) {
      return res.status(502).json({ error: 'Could not send the reset email. Please try again later.' });
    }

    res.json({ ok: true, email: maskEmail(t.email) });
  } catch (err) {
    console.error('therapist forgot error:', err);
    res.status(500).json({ error: 'Failed to create reset token' });
  }
});

// ── Therapist: reset password ────────────────────────────────────────────────
router.post('/therapist/reset', resetLimiter, async (req, res) => {
  try {
    const { token, password } = req.body;

    if (!token || !password || typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Invalid request' });
    }

    const result = await pool.query(
      'SELECT * FROM therapists LIMIT 1'
    );
    const t = result.rows[0];

    if (!t || !t.reset_token || !sameToken(t.reset_token, token)) {
      return res.status(400).json({ error: 'Invalid token' });
    }

    if (!t.reset_exp || Date.now() > Number(t.reset_exp)) {
      return res.status(400).json({ error: 'Token expired' });
    }

    const hash = bcrypt.hashSync(password, 10);

    await pool.query(
      'UPDATE therapists SET password = $1, reset_token = NULL, reset_exp = NULL WHERE id = $2',
      [hash, t.id]
    );

    res.json({ ok: true });
  } catch (err) {
    console.error('therapist reset error:', err);
    res.status(500).json({ error: 'Reset failed' });
  }
});

// ── Patient: phone login ─────────────────────────────────────────────────────
router.post('/patient/login', patientLoginLimiter, async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({ error: 'phone required' });
    }

    const inputForms = normalizePhoneForms(phone);

    const result = await pool.query(
      "SELECT * FROM patients WHERE status = 'active'"
    );
    const pts = result.rows;

    const p = pts.find((pt) => {
      const patientForms = normalizePhoneForms(pt.phone);
      return patientForms.some((f) => inputForms.includes(f));
    });

    // Log only counts and the matched patient ID — never phones, names or records.
    console.log(
      `[patient login] active patients checked: ${pts.length}, matched patient id: ${p ? p.id : 'none'}`
    );

    if (!p) {
      return res.status(401).json({ error: 'No active patient found with this number' });
    }

    res.json({
      token: sign({
        id: p.id,
        name: p.name,
        role: 'patient',
        patientId: p.id
      }),
      name: p.name,
      id: p.id
    });
  } catch (err) {
    console.error('patient login error:', err);
    res.status(500).json({ error: 'Patient login failed' });
  }
});
// ── Validate token ──────────────────────────────────────────────────────────
router.get('/me', authAny, (req, res) => {
  res.json({
    id: req.user.id,
    name: req.user.name,
    role: req.user.role,
    patientId: req.user.patientId || req.user.id
  });
});

module.exports = router;