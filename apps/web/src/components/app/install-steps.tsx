'use client';

/** True when AskAlert was opened from its own icon, so there is nothing left to install. */
export function isInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
}

export function InstallSteps() {
  return (
    <div className="space-y-3 text-sm text-muted-foreground">
      <p>It opens faster, and push alerts reach you when your browser is closed.</p>
      <div><p className="font-bold text-foreground">On Android, in Chrome</p><p>Tap the menu (⋮), then Add to Home screen.</p></div>
      <div><p className="font-bold text-foreground">On iPhone, in Safari</p><p>Tap Share, then Add to Home Screen, then Add.</p></div>
    </div>
  );
}
