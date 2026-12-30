// Lines up the two positions of a "start & end in one picture" photo.
// Input: a small ink mask of the photo (1 = drawing, 0 = background), row by row.
// Output, all as fractions of the photo's width / height:
//   split: where the photo is cut between the two figures (the emptiest column near the middle)
//   shift: how far right the end figure sits from where the start figure sits, found by
//          matching the lowest part of the body (hands, knees, feet usually stay put)
//   frame: one box that holds the whole of either figure once they are lined up
export function alignSplit(mask, w, h) {
  const ink = (x, y) => mask[y * w + x] === 1;

  // 1) Cut between the figures: the column with the least ink in the middle 30%..70%.
  const colInk = new Array(w).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink(x, y)) colInk[x]++;
  let best = Infinity, runStart = -1, bestA = Math.round(w / 2), bestB = bestA;
  for (let x = Math.round(w * 0.3); x <= Math.round(w * 0.7); x++) {
    if (colInk[x] < best) { best = colInk[x]; bestA = bestB = x; runStart = x; }
    else if (colInk[x] === best && runStart >= 0 && bestB === x - 1) bestB = x;
    else runStart = -1;
  }
  const split = Math.round((bestA + bestB) / 2);

  // 2) Box around each figure.
  function box(x0, x1) {
    let l = Infinity, r = -1, t = Infinity, b = -1;
    for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) if (ink(x, y)) {
      if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y;
    }
    return r < 0 ? null : { l, r, t, b };
  }
  const A = box(0, split), B = box(split, w);
  if (!A || !B) return null;

  // 3) Match the lowest quarter of the bodies (the parts on the floor).
  const top = Math.min(A.t, B.t), bottom = Math.max(A.b, B.b);
  const y0 = Math.round(bottom - (bottom - top) * 0.25);
  const prof = (x0, x1) => {
    const p = new Array(w).fill(0);
    for (let y = y0; y <= bottom; y++) for (let x = x0; x < x1; x++) if (ink(x, y)) p[x]++;
    return p;
  };
  const pa = prof(0, split), pb = prof(split, w);
  let shift = split, bestScore = -1;
  for (let s = Math.round(w * 0.15); s <= Math.round(w * 0.85); s++) {
    let score = 0;
    for (let x = 0; x < split; x++) { const xb = x + s; if (xb < w) score += Math.min(pa[x], pb[xb]); }
    if (score > bestScore) { bestScore = score; shift = s; }
  }

  // 4) One frame for both: the start figure where it is, the end figure moved back by shift.
  const pad = Math.round(w * 0.015);
  // The frame may reach past the photo's edge (a stretched arm); that part shows as background.
  const l = Math.min(A.l, B.l - shift) - pad;
  const r = Math.max(A.r, B.r - shift) + pad;
  const t = Math.max(0, top - pad), b = Math.min(h - 1, bottom + pad);
  return {
    split: split / w,
    shift: shift / w,
    frame: { x: l / w, y: t / h, w: (r - l + 1) / w, h: (b - t + 1) / h },
  };
}

// Builds the ink mask from image pixels (RGBA): anything clearly different from the corner colour.
export function inkMask(rgba, w, h) {
  const bg = [rgba[0], rgba[1], rgba[2]];
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const d = Math.abs(rgba[i * 4] - bg[0]) + Math.abs(rgba[i * 4 + 1] - bg[1]) + Math.abs(rgba[i * 4 + 2] - bg[2]);
    mask[i] = d > 60 && rgba[i * 4 + 3] > 0 ? 1 : 0;
  }
  return mask;
}
