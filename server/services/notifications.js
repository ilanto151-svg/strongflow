// server/services/notifications.js
// Email through an email account (optional; used only for the therapist's password
// reset when the Google script is not set up).
// Config via environment variables: EMAIL_HOST, EMAIL_PORT, EMAIL_SECURE, EMAIL_USER, EMAIL_PASS, EMAIL_FROM
const nodemailer = require('nodemailer');

let _transport = null;

function getTransport() {
  if (_transport) return _transport;
  if (!process.env.EMAIL_HOST || !process.env.EMAIL_USER) return null;
  _transport = nodemailer.createTransport({
    host:   process.env.EMAIL_HOST,
    port:   parseInt(process.env.EMAIL_PORT || '587', 10),
    secure: process.env.EMAIL_SECURE === 'true',
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });
  return _transport;
}

async function sendEmail(to, subject, text, patientId) {
  const transport = getTransport();
  if (!transport) {
    console.warn(`[Email] Not configured — email skipped (${patientId ?? 'n/a'})`);
    return { ok: false, reason: 'not_configured' };
  }
  try {
    await transport.sendMail({
      from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
      to,
      subject,
      text,
    });
    return { ok: true };
  } catch (err) {
    console.error(`[Email] Send failed (${patientId ?? 'n/a'}):`, err.message);
    return { ok: false, reason: err.message };
  }
}

module.exports = { sendEmail, isEmailConfigured: () => !!getTransport() };
