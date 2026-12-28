const stroke = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const LockGlyph = ({ className = 'size-4' }: { className?: string }) => (
  <svg {...stroke} className={className}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

export const TickGlyph = ({ className = 'size-4' }: { className?: string }) => (
  <svg {...stroke} className={className}>
    <path d="m5 12 5 5 9-10" />
  </svg>
);

export const WhatsAppGlyph = ({ className = 'size-5' }: { className?: string }) => (
  <svg {...stroke} className={className}>
    <path d="M3 21l1.6-4.4A8.5 8.5 0 1 1 8 19.7L3 21z" />
    <path d="M9 8.5c-.3 3 3.5 6.8 6.5 6.5l.5-1.5-2-1-1 1c-1-.4-2.1-1.5-2.5-2.5l1-1-1-2-1.5.5z" />
  </svg>
);

export const Spinner = ({ className = 'size-4' }: { className?: string }) => (
  <span aria-hidden className={`${className} inline-block shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none`} />
);
