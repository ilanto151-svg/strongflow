// Keeps Global Rules on the server so they are the same on every computer and phone.
// The browser copy (localStorage) stays as a fast local cache; every change is also
// sent to the server, and opening a patient loads the server copy.
// First time a browser syncs a patient: whatever this browser has that the server
// doesn't is added (merged), so rules made earlier in this browser are not lost.
import api from './api';

const KEYS = {
  rules:      pid => `om_rules2_${pid}`,
  autofilled: pid => `om_autofilled_${pid}`,
  overridden: pid => `om_overridden_${pid}`,
};
const syncedKey = pid => `om_rules_synced_${pid}`;

function readLocal(field, pid) {
  const raw = localStorage.getItem(KEYS[field](pid));
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
function writeLocal(field, pid, value) {
  localStorage.setItem(KEYS[field](pid), JSON.stringify(value));
}
function hasRules(r) {
  return !!(r && r.scopes && Object.keys(r.scopes).length);
}
function union(a, b) {
  return [...new Set([...(a || []), ...(b || [])])];
}

// Send the current browser copy of one field (or all) to the server. Never throws.
export function pushRules(pid, fields = ['rules', 'autofilled', 'overridden']) {
  if (!pid) return Promise.resolve();
  const body = {};
  for (const f of fields) {
    const v = readLocal(f, pid);
    body[f] = v ?? (f === 'rules' ? {} : []);
  }
  return api.put(`/rules/${pid}`, body).catch(err => {
    console.warn('[rules] could not save to server', err?.message);
  });
}

// Load the server copy into this browser before the rules are used.
export async function syncRulesFromServer(pid) {
  if (!pid) return;
  let server;
  try {
    server = (await api.get(`/rules/${pid}`)).data;
  } catch {
    return; // offline or server error: keep using this browser's copy
  }
  const firstTime = localStorage.getItem(syncedKey(pid)) !== '1';
  const local = {
    rules: readLocal('rules', pid),
    autofilled: readLocal('autofilled', pid),
    overridden: readLocal('overridden', pid),
  };

  if (!server.exists) {
    // Nothing on the server yet: upload what this browser has (if anything).
    if (hasRules(local.rules) || local.autofilled?.length || local.overridden?.length) {
      await pushRules(pid);
    }
    localStorage.setItem(syncedKey(pid), '1');
    return;
  }

  let merged = { rules: server.rules || {}, autofilled: server.autofilled || [], overridden: server.overridden || [] };
  let changed = false;
  if (firstTime) {
    // Add what only this browser has; where both have the same rule, the server's copy stays.
    const scopes = { ...(local.rules?.scopes || {}), ...(merged.rules.scopes || {}) };
    const extra = Object.keys(scopes).length !== Object.keys(merged.rules.scopes || {}).length;
    const af = union(merged.autofilled, local.autofilled);
    const ov = union(merged.overridden, local.overridden);
    changed = extra || af.length !== merged.autofilled.length || ov.length !== merged.overridden.length;
    merged = { rules: { ...merged.rules, scopes }, autofilled: af, overridden: ov };
  }
  writeLocal('rules', pid, merged.rules);
  writeLocal('autofilled', pid, merged.autofilled);
  writeLocal('overridden', pid, merged.overridden);
  if (changed) await pushRules(pid);
  localStorage.setItem(syncedKey(pid), '1');
}
