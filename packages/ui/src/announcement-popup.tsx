import type { ReactNode } from 'react';

/** What an announcement is about. It sets the icon on the popup. */
export const ANNOUNCEMENT_TYPES = { post: 'Post', promo: 'Promo', update: 'Update', event: 'Event', security: 'Security' } as const;
export type AnnouncementType = keyof typeof ANNOUNCEMENT_TYPES;

const ICONS: Record<AnnouncementType, string> = {
  post: 'M5 4h14a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 5 4ZM7.5 8.5h9M7.5 12h9M7.5 15.5h9',
  promo: 'm12 3 2.1 1.7 2.7-.2.8 2.6 2.2 1.5-.9 2.5.9 2.6-2.2 1.5-.8 2.6-2.7-.2L12 19.3l-2.1-1.7-2.7.2-.8-2.6-2.2-1.5.9-2.6-.9-2.5 2.2-1.5.8-2.6 2.7.2L12 3ZM9.5 14l5-5.5M9.7 9.1h.01M14.3 13.4h.01',
  update: 'M10 5.5c.6 4 1.9 5.3 6 6-4.1.7-5.4 2-6 6-.6-4-1.9-5.3-6-6 4.1-.7 5.4-2 6-6ZM18 3.5v4M16 5.5h4M18.5 15.5v4M16.5 17.5h4',
  event: 'M5 5.5h14A1.5 1.5 0 0 1 20.5 7v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7A1.5 1.5 0 0 1 5 5.5ZM3.5 10.5h17M8 3v4M16 3v4M7.5 14.5h3v2.5h-3z',
  security: 'M12 3 5 5.8V11c0 4.6 2.9 7.9 7 9.5 4.1-1.6 7-4.9 7-9.5V5.8L12 3ZM9 11.8l2.2 2.2L15.2 10',
};

function TypeIcon({ type, size }: { type: AnnouncementType; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[type]} />
    </svg>
  );
}

/** Shown when there is no picture: our colours and the alert waves. */
function DefaultArt() {
  return (
    <svg viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full" aria-hidden>
      <rect width="400" height="200" className="fill-navy-900" />
      <g className="fill-none stroke-navy-700" strokeWidth="1.5">{[50, 90, 130, 170, 210].map((r) => <circle key={r} cx="330" cy="36" r={r} />)}</g>
      <circle cx="330" cy="36" r="20" className="fill-orange-500" />
      <path d="M0 158c70-34 130-30 200-6s130 26 200-8v56H0Z" className="fill-navy-700" />
      <path d="M0 184c80-22 150-14 220 0s120 8 180-10v26H0Z" className="fill-orange-500/80" />
    </svg>
  );
}

/** How an announcement popup looks, for the app and for the preview in Admin. The close button and the actions come from the page. */
export function AnnouncementPopup({ type, image, alt, title, body, titleId, close, actions }: { type: AnnouncementType; image: string | null; alt: string; title: string; body: string; titleId?: string; close: ReactNode; actions: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[1.75rem] bg-card text-foreground">
      <div className="relative aspect-[12/5] w-full bg-navy-900">
        {image ? <img src={image} alt={alt} className="absolute inset-0 size-full object-cover" /> : <DefaultArt />}
        <div className="absolute right-2.5 top-2.5">{close}</div>
      </div>
      <div className="relative mx-auto -mt-8 flex size-16 items-center justify-center rounded-full border-4 border-card bg-orange-500 text-navy-900"><TypeIcon type={type} size={28} /></div>
      <div className="space-y-2 px-5 pb-4 pt-3 text-center">
        <h2 id={titleId} className="break-words text-lg font-extrabold leading-snug">{title}</h2>
        <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{body}</p>
        <div className="pt-2">{actions}</div>
      </div>
    </div>
  );
}
