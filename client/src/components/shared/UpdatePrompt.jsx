import { useRegisterSW } from 'virtual:pwa-register/react';

// When a new version is deployed, show a small message instead of reloading by itself,
// so a patient in the middle of a workout is never interrupted.
export default function UpdatePrompt() {
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      // Look for a new version every hour while the app stays open.
      if (reg) setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    }
  });

  if (!needRefresh) return null;

  return (
    <div className="pwa-update" role="status">
      <span>A new version of StrongFlow is available.</span>
      <button className="btn btn-primary" style={{ fontSize: 13 }} onClick={() => updateServiceWorker(true)}>Tap to refresh</button>
      <button className="btn btn-ghost" style={{ fontSize: 13 }} onClick={() => setNeedRefresh(false)}>Later</button>
    </div>
  );
}
