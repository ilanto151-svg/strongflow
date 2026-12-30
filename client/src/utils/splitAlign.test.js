import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignSplit } from './splitAlign.js';

// Draws a little "figure" into a mask: a body block and two feet on the floor.
function draw(mask, w, x, y, bw, bh, feet) {
  for (let yy = y; yy < y + bh; yy++) for (let xx = x; xx < x + bw; xx++) mask[yy * w + xx] = 1;
  feet.forEach(fx => { for (let yy = 80; yy < 90; yy++) for (let xx = fx; xx < fx + 4; xx++) mask[yy * w + xx] = 1; });
}

test('start & end photo: finds the cut, lines the feet up, frame holds both figures', () => {
  const w = 200, h = 100, mask = new Uint8Array(w * h);
  draw(mask, w, 10, 40, 40, 40, [12, 44]);           // start: feet at 12 and 44
  draw(mask, w, 125, 20, 60, 20, [127, 159]);       // end: same feet, 115 further right, body raised and longer
  for (let yy = 40; yy < 80; yy++) mask[yy * w + 150] = 1; // end figure's support column
  const r = alignSplit(mask, w, h);
  assert.ok(r);
  assert.ok(r.split * w > 50 && r.split * w < 125, `cut at ${r.split * w}`);
  assert.equal(Math.round(r.shift * w), 115);
  // frame covers the start figure (10..54) and the end figure moved back (10..70)
  assert.ok(r.frame.x * w <= 10);
  assert.ok((r.frame.x + r.frame.w) * w >= 70);
  assert.ok(r.frame.y * h <= 20 && (r.frame.y + r.frame.h) * h >= 89);
});

test('start & end photo: an empty half gives no lining up', () => {
  const w = 100, h = 50, mask = new Uint8Array(w * h);
  for (let y = 10; y < 20; y++) for (let x = 5; x < 20; x++) mask[y * w + x] = 1;
  assert.equal(alignSplit(mask, w, h), null);
});
