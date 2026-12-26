// server/services/push.js
// Web push (phone notifications) for the installed StrongFlow app.
// Keys come only from Railway variables: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT.
// If they are missing, push is simply off and nothing is sent.
const webpush = require('web-push');
const { pool } = require('../pg');

const PUBLIC_KEY  = process.env.VAPID_PUBLIC_KEY  || '';
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const SUBJECT     = process.env.VAPID_SUBJECT     || 'mailto:noreply@strongflow.app';

const enabled = !!(PUBLIC_KEY && PRIVATE_KEY);
if (enabled) {
  webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
} else {
  console.log('ℹ️ Push notifications off (VAPID keys not set)');
}

// The text is deliberately generic: no exercise or health details ever leave the server.
const PLAN_UPDATED = {
  title: 'StrongFlow',
  body: 'Your exercise plan was updated',
  url: '/patient',
  tag: 'plan-updated',
};

// Sends to every device of one patient. Removes devices the push service says are gone.
async function sendToPatient(patientId, payload) {
  const { rows } = await pool.query(
    'SELECT endpoint, subscription FROM push_subscriptions WHERE patient_id = $1',
    [patientId]
  );
  let sent = 0;
  for (const row of rows) {
    try {
      await webpush.sendNotification(JSON.parse(row.subscription), JSON.stringify(payload), { TTL: 24 * 60 * 60 });
      sent++;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [row.endpoint]);
      } else {
        // Log the status only, never the subscription or the patient's details.
        console.error('[push] send failed, status:', err.statusCode || err.message);
      }
    }
  }
  return { devices: rows.length, sent };
}

// Sends to every phone of the therapist (e.g. "a patient forgot their code").
async function sendToTherapist(therapistId, payload) {
  const { rows } = await pool.query(
    'SELECT endpoint, subscription FROM therapist_push_subscriptions WHERE therapist_id = $1',
    [therapistId]
  );
  let sent = 0;
  for (const row of rows) {
    try {
      await webpush.sendNotification(JSON.parse(row.subscription), JSON.stringify(payload), { TTL: 24 * 60 * 60 });
      sent++;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await pool.query('DELETE FROM therapist_push_subscriptions WHERE endpoint = $1', [row.endpoint]);
      } else {
        console.error('[push] therapist send failed, status:', err.statusCode || err.message);
      }
    }
  }
  return { devices: rows.length, sent };
}

module.exports = { enabled, PUBLIC_KEY, PLAN_UPDATED, sendToPatient, sendToTherapist };
