// Sound, vibration and "keep the screen on" for the exercise timer.
// Everything here fails quietly on phones that don't support it.

let audioCtx = null;

// Call from a tap (Start / Resume). iPhone only allows sound after the user has tapped.
export function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch { /* no sound on this phone */ }
}

// Short beeps. count = how many, gap in seconds between them.
export function beep(count = 1, freq = 880) {
  try {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    for (let i = 0; i < count; i++) {
      const t = now + i * 0.35;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.27);
    }
  } catch { /* ignore */ }
}

export function vibrate(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* ignore */ }
}

export function wakeLockSupported() {
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
}

// Returns the lock, or null if the phone doesn't allow it.
export async function requestWakeLock() {
  if (!wakeLockSupported()) return null;
  try { return await navigator.wakeLock.request('screen'); }
  catch { return null; }
}

export function releaseWakeLock(lock) {
  try { if (lock && !lock.released) lock.release().catch(() => {}); } catch { /* ignore */ }
}

// ── Spoken cues ("Work", "Rest", "Sprint") ────────────────────────────────
const VOICE_KEY = 'sf_timer_voice_off';

export function voiceOn() {
  try { return localStorage.getItem(VOICE_KEY) !== '1'; } catch { return true; }
}
export function setVoiceOn(on) {
  try { if (on) localStorage.removeItem(VOICE_KEY); else localStorage.setItem(VOICE_KEY, '1'); } catch { /* ignore */ }
}

// Speak a short word. On iPhone the first call has to come from a tap, so Start calls this directly.
export function speak(text) {
  try {
    if (!text || !voiceOn() || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(String(text));
    u.lang = /[\u0590-\u05FF]/.test(text) ? 'he-IL' : 'en-US';
    u.rate = 1;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch { /* no voice on this phone */ }
}
