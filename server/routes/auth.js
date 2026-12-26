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
const googleScript = require('../services/googleScript');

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
// Way 1 (used first): the owner's Google script (GOOGLE_SCRIPT_URL) emails the link
//   to the owner's own Gmail. Way 2: an email account (EMAIL_HOST / EMAIL_USER / EMAIL_PASS).
// The link points to APP_URL (or CLIENT_URL): the address where the app is opened.
router.post('/therapist/forgot', resetLimiter, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM therapists LIMIT 1'
    );
    const t = result.rows[0];
    if (!t) {
      return res.status(404).json({ error: 'No therapist account' });
    }

    const appUrl = String(process.env.APP_URL || process.env.CLIENT_URL || '').replace(/\/+$/, '');
    const viaGoogle = googleScript.isConfigured();
    const viaEmail = !viaGoogle && isEmailConfigured() && !!t.email;
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(appUrl) || (!viaGoogle && !viaEmail)) {
      console.warn('[password reset] requested, but sending or APP_URL is not set up');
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

    if (viaGoogle) {
      try {
        await googleScript.callGoogleScript({ type: 'reset', link: resetUrl }, 30000);
      } catch (err) {
        console.error('[password reset] Google script failed:', err.message);
        return res.status(502).json({ error: 'Could not send the reset email. Please try again later.' });
      }
      return res.json({ ok: true, email: 'your Gmail' });
    }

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
// Wrong-code counter per patient: after 5 wrong codes, that patient is locked for 15 minutes.
const pinFails = new Map(); // patientId -> { count, until }
const PIN_MAX_FAILS = 5;
const PIN_LOCK_MS = 15 * 60 * 1000;

function pinLocked(id) {
  const f = pinFails.get(id);
  return !!(f && f.until && f.until > Date.now());
}
function pinFailed(id) {
  const f = pinFails.get(id) || { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= PIN_MAX_FAILS) { f.until = Date.now() + PIN_LOCK_MS; f.count = 0; }
  pinFails.set(id, f);
}

async function findActivePatientByPhone(phone) {
  const inputForms = normalizePhoneForms(phone);
  const { rows } = await pool.query(
    "SELECT id, name, phone, therapist_id, pin_hash FROM patients WHERE status = 'active'"
  );
  return rows.find((pt) => normalizePhoneForms(pt.phone).some((f) => inputForms.includes(f))) || null;
}

const validPin = (pin) => /^\d{4}$/.test(String(pin || ''));

// ── Patient: phone + 4-digit code ────────────────────────────────────────────
// Step 1: phone only -> { needPin: 'set' } (no code yet) or { needPin: 'enter' }.
// Step 2: phone + pin -> token. With no code yet, the pin given becomes the code.
router.post('/patient/login', patientLoginLimiter, async (req, res) => {
  try {
    const { phone, pin } = req.body;

    if (!phone) {
      return res.status(400).json({ error: 'phone required' });
    }

    const p = await findActivePatientByPhone(phone);

    // Log only the matched patient ID — never phones, names or records.
    console.log(`[patient login] matched patient id: ${p ? p.id : 'none'}`);

    if (!p) {
      return res.status(401).json({ error: 'No active patient found with this number' });
    }

    if (pin === undefined || pin === null || pin === '') {
      return res.json({ needPin: p.pin_hash ? 'enter' : 'set' });
    }

    if (!validPin(pin)) {
      return res.status(400).json({ error: 'The code must be 4 digits' });
    }

    if (!p.pin_hash) {
      // First login (or after a reset): this becomes the patient's code.
      const hash = bcrypt.hashSync(String(pin), 10);
      await pool.query(
        'UPDATE patients SET pin_hash = $1, pin_reset_requested_at = NULL WHERE id = $2 AND pin_hash IS NULL',
        [hash, p.id]
      );
    } else {
      if (pinLocked(p.id)) {
        return res.status(429).json({ error: 'Too many wrong codes. Please try again in 15 minutes.' });
      }
      if (!bcrypt.compareSync(String(pin), p.pin_hash)) {
        pinFailed(p.id);
        return res.status(401).json({ error: 'Wrong code' });
      }
      pinFails.delete(p.id);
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

// ── Patient: forgot code -> the therapist gets a phone notification ──────────
router.post('/patient/forgot-pin', resetLimiter, async (req, res) => {
  try {
    const p = req.body?.phone ? await findActivePatientByPhone(req.body.phone) : null;
    if (p && p.pin_hash) {
      await pool.query('UPDATE patients SET pin_reset_requested_at = NOW() WHERE id = $1', [p.id]);
      const push = require('../services/push');
      if (push.enabled) {
        const r = await push.sendToTherapist(p.therapist_id, {
          title: 'StrongFlow',
          body: `${p.name} forgot their login code. Open the patient to reset it.`,
          url: '/therapist',
          tag: `pin-reset-${p.id}`,
        });
        console.log(`[push] pin-reset request for patient ${p.id}: sent ${r.sent}/${r.devices}`);
      }
    }
    // Same answer whether or not the phone was found.
    res.json({ ok: true });
  } catch (err) {
    console.error('forgot pin error:', err);
    res.status(500).json({ error: 'Request failed' });
  }
});

router.get('/me', authAny, (req, res) => {
  res.json({
    id: req.user.id,
    name: req.user.name,
    role: req.user.role,
    patientId: req.user.patientId || req.user.id
  });
});

module.exports = router;