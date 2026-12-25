// Turn the therapist's free-text time ("20 min", "60s", "1:30", "2 דקות") into seconds.
// Returns null when no time can be read, so the timer button simply isn't shown.
// defaultUnit is used for a bare number with no unit: 'min' for exercise time, 'rest' for rest
// (a small bare number like "2" is read as minutes, a larger one like "90" as seconds).

const MAX_SECONDS = 4 * 60 * 60;

const UNIT_RE = new RegExp(
  '(\\d+(?:[.,]\\d+)?)\\s*' +
  '(hours|hour|hrs|hr|h|שעות|שעה' +
  '|minutes|minute|mins|min|m|דקות|דקה|ד\'|\'' +
  '|seconds|second|secs|sec|s|שניות|שנייה|שניה|שנ\'|")?' +
  '(?![a-zא-ת])',
  'gi'
);

function unitSeconds(unit) {
  const u = unit.toLowerCase();
  if (/^(hours|hour|hrs|hr|h|שעות|שעה)$/.test(u)) return 3600;
  if (/^(minutes|minute|mins|min|m|דקות|דקה|ד'|')$/.test(u)) return 60;
  return 1;
}

export function parseDuration(text, defaultUnit = 'min') {
  if (text == null) return null;
  const str = String(text).trim();
  if (!str) return null;

  // A distance, not a time
  if (/(km|ק"מ|קמ|meter|metre|מטר)/i.test(str)) return null;
  // A unit word alone: "דקה", "a minute"
  if (/^(a\s+)?(minute|min|דקה)$/i.test(str)) return 60;

  let total = null;

  // Clock style: 1:30 (m:ss) or 1:05:00 (h:mm:ss)
  const clock = str.match(/(\d+):(\d{1,2})(?::(\d{1,2}))?/);
  if (clock) {
    const [, a, b, c] = clock;
    total = c != null ? (+a) * 3600 + (+b) * 60 + (+c) : (+a) * 60 + (+b);
  } else {
    let withUnit = 0, found = false, bare = [];
    for (const m of str.matchAll(UNIT_RE)) {
      const n = parseFloat(m[1].replace(',', '.'));
      if (!isFinite(n)) continue;
      if (m[2]) { withUnit += n * unitSeconds(m[2]); found = true; }
      else bare.push(n);
    }
    if (found) total = withUnit;
    else if (bare.length === 1) {
      const n = bare[0];
      if (defaultUnit === 'rest') total = n <= 10 ? n * 60 : n;
      else if (defaultUnit === 'sec') total = n;
      else total = n * 60;
    }
  }

  if (total == null) return null;
  total = Math.round(total);
  if (total <= 0 || total > MAX_SECONDS) return null;
  return total;
}

export function formatSeconds(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
