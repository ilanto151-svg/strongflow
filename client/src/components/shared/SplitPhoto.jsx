import { useEffect, useState } from 'react';
import Icon from './Icon';
import { alignSplit, inkMask } from '../../utils/splitAlign';

// A photo that holds the start position on the left and the end position on the right.
// It shows the whole photo with a play button. A tap plays the two positions in turn, lined up
// so the hands, knees and feet stay in the same place; another tap stops it.
// It is the same photo: nothing new is uploaded or stored.

const HALVES = { split: 0.5, shift: 0.5, frame: { x: 0, y: 0, w: 0.5, h: 1 } }; // if lining up fails
const cache = new Map();

function lineUp(src, crossOrigin) {
  if (cache.has(src)) return Promise.resolve(cache.get(src));
  return new Promise(resolve => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => {
      let out = { ...HALVES, ratio: img.naturalWidth / img.naturalHeight };
      try {
        const w = 400, h = Math.max(1, Math.round(400 * img.naturalHeight / img.naturalWidth));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        const found = alignSplit(inkMask(ctx.getImageData(0, 0, w, h).data, w, h), w, h);
        if (found && found.frame.w > 0.2 && found.frame.h > 0.2) out = { ...found, ratio: out.ratio };
      } catch { /* photo from another site that cannot be read: use plain halves */ }
      cache.set(src, out);
      resolve(out);
    };
    img.onerror = () => resolve({ ...HALVES, ratio: 16 / 9 });
    img.src = src;
  });
}

export default function SplitPhoto({ src, alt, crossOrigin, small = false }) {
  const [playing, setPlaying] = useState(false);
  const [fit, setFit] = useState(() => cache.get(src) || null);

  useEffect(() => {
    let live = true;
    lineUp(src, crossOrigin).then(r => { if (live) setFit(r); });
    return () => { live = false; };
  }, [src, crossOrigin]);

  const on = playing && !!fit;
  const toggle = () => setPlaying(p => !p);
  // The button sits under the picture, so it never covers the body.
  const control = (
    <button type="button" className="sp-btn" onClick={toggle} aria-pressed={on}>
      <Icon name={on ? 'pause' : 'play'} size={16} />
      {on ? 'Stop' : 'Play movement'}
    </button>
  );

  if (!on) {
    return (
      <div className={`sp-box${small ? ' sp-small' : ''}`}>
        <div className="sp-wrap" onClick={toggle}>
          <img crossOrigin={crossOrigin} src={src} alt={alt} className="sp-whole" />
        </div>
        {control}
      </div>
    );
  }

  const { frame: f, shift, split, ratio } = fit;
  const aspect = (f.w * ratio) / f.h;                // frame width / height
  const layer = dx => ({
    width: `${100 / f.w}%`, height: `${100 / f.h}%`,
    left: `${-(f.x + dx) / f.w * 100}%`, top: `${-f.y / f.h * 100}%`,
  });
  const width = small ? '240px' : `min(90vw, calc(56vh * ${aspect}))`;
  return (
    <div className={`sp-box${small ? ' sp-small' : ''}`}>
      <div className="sp-wrap sp-on" onClick={toggle} style={{ aspectRatio: String(aspect), width }}>
        <img crossOrigin={crossOrigin} src={src} alt={alt ? `${alt}: start` : ''} className="sp-layer"
          style={{ ...layer(0), clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }} />
        <img crossOrigin={crossOrigin} src={src} alt="" className="sp-layer sp-end"
          style={{ ...layer(shift), clipPath: `inset(0 0 0 ${split * 100}%)` }} />
        <span className="sp-label sp-label-start">Start</span>
        <span className="sp-label sp-label-end">End</span>
      </div>
      {control}
    </div>
  );
}
