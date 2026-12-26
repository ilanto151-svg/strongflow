// Talks to the owner's own Google Apps Script web app (GOOGLE_SCRIPT_URL).
// The script runs in the owner's Google account and does two things only:
//   type 'backup' -> saves a locked backup file in Drive folder "StrongFlow backups"
//   type 'reset'  -> emails a password-reset link to the owner's own Gmail
// Script code: server/backup/google-apps-script.gs
function scriptUrl() {
  return process.env.GOOGLE_SCRIPT_URL || '';
}

function isConfigured() {
  return /^https:\/\/script\.google\.com\//.test(scriptUrl());
}

async function callGoogleScript(payload, timeoutMs = 180000) {
  if (!isConfigured()) throw new Error('GOOGLE_SCRIPT_URL is not set');
  const res = await fetch(scriptUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(payload),
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let out = null;
  try { out = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok || !out || out.ok !== true) {
    throw new Error(`Google script did not confirm (HTTP ${res.status})${out && out.error ? ': ' + out.error : ''}`);
  }
  return out;
}

module.exports = { isConfigured, callGoogleScript };
