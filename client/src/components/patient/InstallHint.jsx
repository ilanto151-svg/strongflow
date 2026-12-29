import { useEffect, useState } from 'react';
import { track } from '../../utils/usage';

// Small, dismissible tip that shows patients how to add StrongFlow to the home screen.
// Hidden when the app is already installed (opened from the icon) or after "Not now".
const DISMISS_KEY = 'sf_install_hint_dismissed';

const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS

// Pages opened inside another app (Facebook, Instagram, Google app, etc.) can't be added to the home screen.
const isInAppBrowser = () => /FBAN|FBAV|Instagram|Line\/|GSA\/|LinkedInApp|Snapchat|Twitter/i.test(navigator.userAgent);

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
    track('install_hint', 'not_now');
    localStorage.setItem(DISMISS_KEY, '1');
    setHidden(true);
  }

  async function install() {
    installEvent.prompt();
    const choice = await installEvent.userChoice.catch(() => null);
    track('install_hint', choice?.outcome === 'accepted' ? 'installed' : 'install_tap');
    setInstallEvent(null);
  }

  return (
    <div className="pwa-banner">
      <span style={{ fontSize: 22 }}>📲</span>
      <div style={{ flex: 1 }}>
        <strong>Add StrongFlow to your home screen</strong>
        <div style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 2 }}>
          {ios
            ? <>
                {isInAppBrowser() && <>First open this page in <b>Safari</b>. </>}
                In Safari, tap <b>Share ⬆︎</b>. If you don't see it, tap the <b>⋯</b> or <b>☰</b> menu next to the address, then <b>Share</b>.
                Then choose <b>Add to Home Screen</b>, open StrongFlow from the new icon and sign in once.
              </>
            : <>Open it like an app, full screen, with your plan available offline.</>}
        </div>
      </div>
      {!ios && <button className="btn btn-primary" style={{ fontSize: 13 }} onClick={install}>Install</button>}
      <button className="btn btn-ghost" style={{ fontSize: 13 }} onClick={dismiss}>Not now</button>
    </div>
  );
}
