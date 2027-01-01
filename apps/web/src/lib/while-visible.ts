/** Looks every `ms` while the tab is in view, and at once when the person comes back to it. Nothing is asked of the server while it is hidden. Returns how to stop. */
export function whileVisible(look: () => void, ms: number): () => void {
  const go = () => { if (document.visibilityState === 'visible') look(); };
  const timer = window.setInterval(go, ms);
  document.addEventListener('visibilitychange', go);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', go);
  };
}
