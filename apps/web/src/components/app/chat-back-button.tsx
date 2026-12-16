import { cn } from '@askalert/ui';

/**
 * Back to the chat list. A plain link on purpose: the app is a static export, so a full page load
 * always reaches the list, where a soft client navigation can fail.
 */
export function ChatBackButton({ href, label, className }: { href: string; label: string; className?: string }) {
  return (
    <a
      href={href}
      aria-label={label}
      className={cn(
        'group flex size-11 shrink-0 items-center justify-center rounded-full border border-border/70 bg-card text-foreground shadow-sm transition',
        'hover:border-orange-500/50 hover:bg-orange-500/10 active:scale-95',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
        className,
      )}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden className="transition group-hover:-translate-x-0.5">
        <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  );
}
