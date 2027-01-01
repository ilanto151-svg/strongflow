// Personal bests for walking / running: highest average speed, longest distance and longest time
// in one workout, per exercise name. A record needs at least one earlier result to beat, and for
// speed and distance at least 0.5 km, so a GPS jump does not count.
export const MIN_KM_FOR_RECORD = 0.5;

// Best earlier results for one exercise, from the patient's sent reports (not the given day)
export function bestsFor(reports, name, skipDayKey) {
  const best = { kmh: null, km: null, min: null };
  for (const r of reports || []) {
    if (Number(r.day_key) === Number(skipDayKey)) continue;
    for (const e of Object.values(r.session_data || {})) {
      if (!e || e.name !== name || !e.distance) continue;
      const { km, min, kmh } = e.distance;
      if (Number(km) >= MIN_KM_FOR_RECORD) {
        if (Number(kmh) > 0 && (best.kmh == null || Number(kmh) > best.kmh)) best.kmh = Number(kmh);
        if (best.km == null || Number(km) > best.km) best.km = Number(km);
      }
      if (Number(min) > 0 && (best.min == null || Number(min) > best.min)) best.min = Number(min);
    }
  }
  return best;
}

// Which of speed / distance / time beat the earlier best: e.g. ['speed', 'time']
export function newRecords({ km, min, kmh }, best) {
  const out = [];
  if (!best) return out;
  const bigEnough = Number(km) >= MIN_KM_FOR_RECORD;
  if (bigEnough && best.kmh != null && Number(kmh) > best.kmh) out.push('speed');
  if (bigEnough && best.km != null && Number(km) > best.km) out.push('distance');
  if (best.min != null && Number(min) > best.min) out.push('time');
  return out;
}

const WORD = { speed: 'speed', distance: 'distance', time: 'time' };
export function recordTitle(list) {
  const words = list.map(k => WORD[k]);
  if (words.length <= 1) return `New best ${words[0] || ''}!`;
  return `New best ${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}!`;
}
