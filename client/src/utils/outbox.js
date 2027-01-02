// Reports that could not be sent because there was no internet. They wait on this phone and are
// sent by themselves when the connection comes back, so a finished workout is never lost.
// One waiting report per patient and day: a newer one for the same day replaces the older.
const KEY = 'sf_outbox';
export const OUTBOX_EVENT = 'sf-outbox';

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}
function write(box) {
  try { localStorage.setItem(KEY, JSON.stringify(box)); } catch { /* storage full or off */ }
  try { window.dispatchEvent(new Event(OUTBOX_EVENT)); } catch { /* not in a browser */ }
}

export function queueReport(pid, body) {
  const box = read();
  box[`${pid}_${body.day_key}`] = { pid, body, at: Date.now() };
  write(box);
}

export function isWaiting(pid, dayKey) {
  return `${pid}_${dayKey}` in read();
}

export function waitingCount(pid) {
  return Object.values(read()).filter(x => x.pid === pid).length;
}

// Try to send every waiting report. Stops at the first network error (still offline).
// A report the server refuses (4xx) is dropped so it does not wait for ever; a 5xx stays.
export async function flushOutbox(post) {
  const box = read();
  let sent = 0;
  for (const [k, item] of Object.entries(box)) {
    try {
      await post(`/reports/${item.pid}`, item.body);
      delete box[k];
      sent += 1;
    } catch (err) {
      if (!err?.response) break;
      if (err.response.status >= 400 && err.response.status < 500) delete box[k];
    }
  }
  write(box);
  return sent;
}
