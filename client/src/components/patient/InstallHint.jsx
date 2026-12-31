import { useEffect, useState } from 'react';
import { track } from '../../utils/usage';
import Icon from '../shared/Icon';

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
      <span className="pwa-icon"><Icon name="phone" size={20} /></span>
      <div className="pwa-text">
        <strong>Add to home screen</strong>
        <div className="pwa-sub">
          {ios
            ? <>
                {isInAppBrowser() && <>Open this page in <b>Safari</b> first. </>}
                Tap <b>Share</b> (or <b>⋯</b>, then Share), then <b>Add to Home Screen</b>, and open StrongFlow from the new icon.
              </>
            : <>Opens like an app, also offline</>}
        </div>
      </div>
      {!ios && <button className="btn btn-primary" onClick={install}>Install</button>}
      <button className="pwa-close" aria-label="Not now" onClick={dismiss}><Icon name="close" size={16} /></button>
    </div>
  );
}
