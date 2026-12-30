import { useState } from 'react';
import Icon from './Icon';

// A photo that holds the start position on the left half and the end position on the right half.
// It shows the whole photo with a play button. A tap plays the two halves in turn, so the
// patient sees the movement; another tap stops it. No new upload: it is the same photo, cut in two.
export default function SplitPhoto({ src, alt, crossOrigin }) {
  const [playing, setPlaying] = useState(false);
  const [ratio, setRatio] = useState(16 / 9); // whole photo, width / height

  function onLoad(e) {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    if (w && h) setRatio(w / h);
  }

  if (!playing) {
    return (
      <button type="button" className="sp-wrap" onClick={() => setPlaying(true)} aria-label={`Play ${alt || 'movement'}`}>
        <img crossOrigin={crossOrigin} src={src} alt={alt} onLoad={onLoad} className="sp-whole" />
        <span className="sp-play"><Icon name="play" size={26} /></span>
      </button>
    );
  }

  const half = ratio / 2;
  return (
    <button type="button" className="sp-wrap sp-on" onClick={() => setPlaying(false)} aria-label="Stop"
      style={{ aspectRatio: String(half), width: `min(90vw, calc(62vh * ${half}))` }}>
      <img crossOrigin={crossOrigin} src={src} alt={alt ? `${alt}: start` : ''} className="sp-half sp-start" />
      <img crossOrigin={crossOrigin} src={src} alt="" className="sp-half sp-end" />
      <span className="sp-label sp-label-start">Start</span>
      <span className="sp-label sp-label-end">End</span>
      <span className="sp-stop"><Icon name="pause" size={18} /></span>
    </button>
  );
}
