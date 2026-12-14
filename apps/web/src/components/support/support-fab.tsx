import Link from 'next/link';

/** Round button on the Menu page, above the Menu tab, that opens Dispute/Support. */
export function SupportFab({ href }: { href: string }) {
  return (
    <Link
      href={href}
      aria-label="Dispute or support"
      className="fixed bottom-[calc(6.5rem+env(safe-area-inset-bottom))] right-4 z-30 flex size-14 items-center justify-center rounded-full bg-orange-500 text-navy-900 shadow-[0_12px_28px_var(--glow-orange-strong)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-950 lg:bottom-8 lg:right-8"
    >
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M4 14v-2a8 8 0 0 1 16 0v2M4 14a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2v-2Zm16 0a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2v-2Zm-3 4c0 1.7-2 2.5-5 2.5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </Link>
  );
}
