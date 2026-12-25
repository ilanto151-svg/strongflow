// Make an exercise photo small before it is saved.
// Photos from a phone camera are often 3–5 MB; on a phone screen a 1000-pixel
// JPEG looks the same and weighs about a tenth. GIFs are kept as they are,
// so an animated GIF keeps moving.

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Read error'));
    r.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image error'));
    img.src = src;
  });
}

export async function shrinkImageFile(file, maxSide = 1000, quality = 0.8) {
  const original = await readAsDataURL(file);
  if (!file.type || !file.type.startsWith('image/') || file.type === 'image/gif') return original;

  try {
    const img = await loadImage(original);
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';           // JPEG has no transparency
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const small = canvas.toDataURL('image/jpeg', quality);
    return small.length < original.length ? small : original;
  } catch {
    return original;                     // if the browser can't read it, keep the file as it was
  }
}
