/** Brings the next step into view and moves the keyboard there, so a tap that opens something further up or down the page is never missed. */
export function scrollToStep(node: HTMLElement | null): void {
  if (!node) return;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  node.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  node.focus({ preventScroll: true });
}
