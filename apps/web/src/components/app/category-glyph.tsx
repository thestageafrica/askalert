import { cn } from '@askalert/ui';

const accents: Record<string, string> = {
  shortlets:               'from-orange-400/25 to-orange-500/5   text-orange-700',
  events:                  'from-navy-700/20  to-navy-950/5      text-navy-900 dark:text-surface',
  'home-care':             'from-success/25   to-success/5       text-success-foreground',
  security:                'from-navy-800/20  to-navy-950/5      text-navy-900 dark:text-surface',
  'car-hire':              'from-orange-400/20 to-orange-500/5   text-orange-700',
  'beauty-at-home':        'from-pink-400/20  to-pink-500/5      text-pink-700 dark:text-pink-300',
  'auto-services':         'from-slate-400/20 to-slate-500/5     text-slate-700 dark:text-slate-300',
  tailoring:               'from-purple-400/20 to-purple-500/5   text-purple-700 dark:text-purple-300',
  carpentry:               'from-amber-400/20  to-amber-500/5    text-amber-700 dark:text-amber-300',
  'professional-services': 'from-teal-400/20 to-teal-500/5      text-teal-700 dark:text-teal-300',
  tutors:                  'from-blue-400/20  to-blue-500/5      text-blue-700 dark:text-blue-300',
  'real-estate':           'from-emerald-400/20 to-emerald-500/5 text-emerald-700 dark:text-emerald-300',
  'business-services':     'from-indigo-400/20 to-indigo-500/5   text-indigo-700 dark:text-indigo-300',
  default:                 'from-orange-500/15 to-card-muted     text-orange-700',
};

export function CategoryGlyph({
  slug,
  live,
  className,
}: {
  slug: string;
  live?: boolean;
  className?: string;
}) {
  const accent = accents[slug] ?? accents.default;

  return (
    <div
      className={cn(
        'flex size-11 items-center justify-center rounded-2xl bg-gradient-to-br',
        accent,
        !live && 'opacity-70 grayscale-[0.35]',
        className,
      )}
      aria-hidden
    >
      <SlugIcon slug={slug} />
    </div>
  );
}

function SlugIcon({ slug }: { slug: string }) {
  switch (slug) {
    case 'shortlets':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      );
    case 'events':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <rect x="3" y="5" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.8" />
          <path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M12 3v4M9 15l2 2 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'home-care':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M9 10h.01M12 10h.01M15 10h.01M4 6h16v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M8 18v2M16 18v2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'security':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M12 3 4 7v5c0 4.4 3.4 8.5 8 9.5 4.6-1 8-5.1 8-9.5V7l-8-4Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M9 12l2 2 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'car-hire':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M6 14H4a1 1 0 0 1-1-1v-2l2-5h14l2 5v2a1 1 0 0 1-1 1h-2" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="6" y="14" width="12" height="5" rx="1" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="8" cy="19" r="1.5" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="16" cy="19" r="1.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M9 10h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'beauty-at-home':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M12 2C9 2 6 5 6 9c0 2.5 1 4.5 2.5 5.8L8 20h8l-.5-5.2C17 13.5 18 11.5 18 9c0-4-3-7-6-7Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M9 20h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M10.5 8.5c0-1 .7-2 1.5-2s1.5 1 1.5 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'auto-services':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" />
          <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'tailoring':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M12 2 7 7l-3 7 8 2 8-2-3-7-5-5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M12 16v6M9 22h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="12" cy="9" r="1.5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'carpentry':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M14.5 4 20 9.5l-9 9.5H5v-6L14.5 4Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M14 9l1.5 1.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M3 21l3-3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'professional-services':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <rect x="2" y="7" width="20" height="14" rx="2" stroke="currentColor" strokeWidth="1.8" />
          <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M12 12v4M10 14h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'tutors':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M12 3 2 8l10 5 10-5-10-5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M2 8v6M22 8v6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M6 10.5v5a6 6 0 0 0 12 0v-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'real-estate':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M3 21h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M5 21V9l7-6 7 6v12" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="9" y="14" width="2.5" height="7" rx="0.5" stroke="currentColor" strokeWidth="1.5" />
          <rect x="12.5" y="14" width="2.5" height="7" rx="0.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M9 10h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'business-services':
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M3 7h18v13H3z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M3 13h18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M10 13v2M14 13v2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M7 17 17 7M10 7h7v7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}
