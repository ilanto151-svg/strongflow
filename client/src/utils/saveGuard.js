// Runs a save / delete and tells the therapist when it did not work.
// Returns true when it worked, false when it failed and they chose not to try again.
export async function runWithRetry(action, what = 'save') {
  for (;;) {
    try {
      await action();
      return true;
    } catch (err) {
      const detail = err?.response?.data?.error;
      const offline = !err?.response;
      const msg = `Could not ${what}.` +
        (offline ? ' Please check your internet connection.' : detail ? ` ${detail}.` : '') +
        '\n\nTry again?';
      if (!window.confirm(msg)) return false;
    }
  }
}
