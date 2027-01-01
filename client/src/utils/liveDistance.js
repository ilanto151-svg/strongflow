// The distance being measured right now (GPS), so the full screen timer can show it too.
// Only in memory on this phone: { km, kmh, ms } while measuring, null otherwise.
let current = null;
const listeners = new Set();

export function setLiveDistance(v) {
  current = v;
  listeners.forEach(fn => fn(current));
}

export function subscribeLiveDistance(fn) {
  listeners.add(fn);
  fn(current);
  return () => listeners.delete(fn);
}
