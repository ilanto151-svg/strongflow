import { useEffect, useState } from 'react';

// Small, dismissible tip that shows patients how to add StrongFlow to the home screen.
// Hidden when the app is already installed (opened from the icon) or after "Not now".
const DISMISS_KEY = 'sf_install_hint_dismissed';

const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS

export default function InstallHint() {
  const [installEvent, setInstallEvent] = useState(null); // Android/Chrome install prompt
  const [hidden, setHidden] = useState(() => isStandalone() || localStorage.getItem(DISMISS_KEY) === '1');

  useEffect(() => {
    const onPrompt = e => { e.preventDefault(); setInstallEvent(e); };
    const onInstalled = () => setHidden(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (hidden) return null;
  const ios = isIOS();
  if (!ios && !installEvent) return null; // nothing useful to offer on this browser

  function dismiss() {
    localStorage.setItem(DISMISS_KEY, '1');
    setHidden(true);
  }

  async function install() {
    installEvent.prompt();
    await installEvent.userChoice.catch(() => null);
    setInstallEvent(null);
  }

  return (
    <div className="pwa-banner">
      <span style={{ fontSize: 22 }}>📲</span>
      <div style={{ flex: 1 }}>
        <strong>Add StrongFlow to your home screen</strong>
        <div style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 2 }}>
          {ios
            ? <>In Safari, tap the Share button <b>⬆︎</b>, then <b>Add to Home Screen</b>. After that, open StrongFlow from the new icon and sign in once.</>
            : <>Open it like an app, full screen, with your plan available offline.</>}
        </div>
      </div>
      {!ios && <button className="btn btn-primary" style={{ fontSize: 13 }} onClick={install}>Install</button>}
      <button className="btn btn-ghost" style={{ fontSize: 13 }} onClick={dismiss}>Not now</button>
    </div>
  );
}
