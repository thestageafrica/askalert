/** The public site's icons: drawn here on a 24 px grid, 2 px strokes, so no icon package is needed. Decorative: hidden from screen readers. */
import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Stroke({ size = 24, children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false" {...props}>
      {children}
    </svg>
  );
}

/** The WhatsApp mark: a round speech bubble with a handset. Filled, so it reads at 16 px. */
export function WhatsAppIcon({ size = 24, ...props }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden focusable="false" {...props}>
      <path fill="currentColor" d="M12 2.2a9.8 9.8 0 0 0-8.43 14.8L2.3 21.7l4.83-1.24A9.8 9.8 0 1 0 12 2.2Zm0 1.75a8.05 8.05 0 1 1-4.2 14.92l-.3-.18-2.86.73.76-2.78-.2-.32A8.05 8.05 0 0 1 12 3.95Z" />
      <path fill="currentColor" d="M8.94 7.3c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.07 3.3 5.1 4.5 2.52 1 3.03.8 3.58.75.55-.05 1.77-.72 2.02-1.42.25-.7.25-1.3.18-1.42-.08-.13-.28-.2-.58-.35-.3-.15-1.77-.87-2.04-.97-.28-.1-.48-.15-.68.15-.2.3-.78.97-.95 1.17-.18.2-.35.22-.65.07-.3-.15-1.27-.47-2.42-1.5-.9-.8-1.5-1.78-1.67-2.08-.18-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.18.2-.3.3-.5.1-.2.05-.38-.03-.53-.07-.15-.66-1.63-.92-2.23-.24-.58-.48-.5-.67-.5h-.57Z" />
    </svg>
  );
}

export const GiftIcon = (p: IconProps) => <Stroke {...p}><rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M12 8v12.5M5.5 12v7.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V12M12 8S10.6 3.5 8 4.2C6.2 4.7 6.6 7.4 8.5 8M12 8s1.4-4.5 4-3.8c1.8.5 1.4 3.2-.5 3.8" /></Stroke>;
export const PinIcon = (p: IconProps) => <Stroke {...p}><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.4" /></Stroke>;
export const BadgeCheckIcon = (p: IconProps) => <Stroke {...p}><path d="M12 2.8 14.2 4.4l2.7-.1.8 2.6 2.2 1.6-.9 2.5.9 2.5-2.2 1.6-.8 2.6-2.7-.1L12 19.2l-2.2-1.6-2.7.1-.8-2.6-2.2-1.6.9-2.5-.9-2.5 2.2-1.6.8-2.6 2.7.1Z" /><path d="m8.8 11.2 2.2 2.2 4.2-4.3" /></Stroke>;
export const SlidersIcon = (p: IconProps) => <Stroke {...p}><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></Stroke>;
export const LockIcon = (p: IconProps) => <Stroke {...p}><rect x="5" y="10.5" width="14" height="10" rx="2.2" /><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" /><circle cx="12" cy="15.5" r="1.2" /></Stroke>;
export const ReceiptIcon = (p: IconProps) => <Stroke {...p}><path d="M6 3h12v18l-2.5-1.6L13 21l-2.5-1.6L8 21l-2-1.3Z" /><path d="M9 8h6M9 12h6M9 16h3" /></Stroke>;
export const LifebuoyIcon = (p: IconProps) => <Stroke {...p}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.5" /><path d="m6 6 3.5 3.5M14.5 14.5 18 18M18 6l-3.5 3.5M9.5 14.5 6 18" /></Stroke>;
export const UserCheckIcon = (p: IconProps) => <Stroke {...p}><circle cx="10" cy="8" r="3.6" /><path d="M3.5 20c.6-3.6 3.3-5.5 6.5-5.5 1.5 0 2.9.4 4 1.2M15.5 18.5l2 2 3.5-3.7" /></Stroke>;
export const ArrowRightIcon = (p: IconProps) => <Stroke {...p}><path d="M5 12h14M13 6l6 6-6 6" /></Stroke>;
export const CheckIcon = (p: IconProps) => <Stroke {...p}><path d="m5 12.5 4.2 4.2L19 7" /></Stroke>;
export const PlusIcon = (p: IconProps) => <Stroke {...p}><path d="M12 5v14M5 12h14" /></Stroke>;
export const MenuIcon = (p: IconProps) => <Stroke {...p}><path d="M4 7h16M4 12h16M4 17h16" /></Stroke>;
export const CloseIcon = (p: IconProps) => <Stroke {...p}><path d="M6 6l12 12M18 6 6 18" /></Stroke>;
export const DownloadIcon = (p: IconProps) => <Stroke {...p}><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" /></Stroke>;
export const ShareIcon = (p: IconProps) => <Stroke {...p}><path d="M12 3v12M8 7l4-4 4 4" /><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" /></Stroke>;
export const SquarePlusIcon = (p: IconProps) => <Stroke {...p}><rect x="4" y="4" width="16" height="16" rx="3.5" /><path d="M12 8.5v7M8.5 12h7" /></Stroke>;
export const SparkIcon = (p: IconProps) => <Stroke {...p}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" /></Stroke>;
export const MailIcon = (p: IconProps) => <Stroke {...p}><rect x="3.5" y="5.5" width="17" height="13" rx="2.2" /><path d="m4.5 7 7.5 6 7.5-6" /></Stroke>;
export const PhoneIcon = (p: IconProps) => <Stroke {...p}><path d="M7.5 3.5h-2a1.5 1.5 0 0 0-1.5 1.6C4.5 13.3 10.7 19.5 18.9 20a1.5 1.5 0 0 0 1.6-1.5v-2l-4-1.6-2 2a12 12 0 0 1-5.4-5.4l2-2Z" /></Stroke>;
export const ClockIcon = (p: IconProps) => <Stroke {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Stroke>;

export const AndroidIcon = (p: IconProps) => <Stroke {...p}><path d="M6 10.5h12V18a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 18ZM6.3 9a5.8 5.8 0 0 1 11.4 0ZM8 5 6.8 3.2M16 5l1.2-1.8M3.5 11v5M20.5 11v5M9.5 19.5V22M14.5 19.5V22" /></Stroke>;
export const AppleIcon = (p: IconProps) => <Stroke {...p}><path d="M16.6 12.7c0-2.2 1.8-3.2 1.9-3.3a4 4 0 0 0-3.2-1.7c-1.4-.1-2.6.8-3.3.8s-1.7-.8-2.9-.8a4.3 4.3 0 0 0-3.6 2.2c-1.6 2.7-.4 6.7 1.1 8.9.7 1.1 1.6 2.3 2.7 2.2 1.1 0 1.5-.7 2.8-.7s1.7.7 2.9.7 1.9-1.1 2.6-2.2a9 9 0 0 0 1.2-2.4 3.7 3.7 0 0 1-2.2-3.7ZM14.3 5.9A3.6 3.6 0 0 0 15.2 3a3.7 3.7 0 0 0-2.4 1.2 3.4 3.4 0 0 0-.9 2.8 3 3 0 0 0 2.4-1.1Z" /></Stroke>;

/** One small picture for each category. A category with none gets the spark. */
const CATEGORY_PATHS: Record<string, ReactNode> = {
  events: <><path d="M5 20 9 8l7 7-11 5ZM9 8l7 7" /><path d="M14 4v2M19 9h2M17.5 5.5l-1.5 1.5M19 14l1.5.5M12 3l.5 1" /></>,
  shortlets: <><path d="M3.5 11 12 4l8.5 7" /><path d="M5.5 9.5V20h13V9.5" /><path d="M10 20v-5h4v5" /></>,
  'home-care': <><path d="M14.5 6.5a4 4 0 0 1-5.2 5.2L4.5 16.5a1.8 1.8 0 0 0 2.5 2.5l4.8-4.8a4 4 0 0 1 5.2-5.2l-2.3 2.3-2.2-.3-.3-2.2Z" /></>,
  beauty: <><path d="M14.5 3.5 20 9l-8.5 8.5a3.9 3.9 0 0 1-5.5-5.5Z" /><path d="M6 12l5.5 5.5M4 20l2-2" /></>,
  'beauty-at-home': <><path d="M14.5 3.5 20 9l-8.5 8.5a3.9 3.9 0 0 1-5.5-5.5Z" /><path d="M6 12l5.5 5.5M4 20l2-2" /></>,
  'auto-services': <><path d="M5 16.5V12l1.8-4.5A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.5L19 12v4.5" /><path d="M3.5 16.5h17M5 12h14" /><circle cx="7.5" cy="16.5" r="1.8" /><circle cx="16.5" cy="16.5" r="1.8" /></>,
  tutors: <><path d="M2.5 9 12 4.5 21.5 9 12 13.5Z" /><path d="M6.5 11v4.5c1.5 1.3 3.5 2 5.5 2s4-.7 5.5-2V11M21.5 9v5" /></>,
  tailoring: <><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="6.5" cy="17.5" r="2.5" /><path d="M8.5 8 20 18M8.5 16 20 6" /></>,
  'tailoring-and-bespoke-fashion': <><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="6.5" cy="17.5" r="2.5" /><path d="M8.5 8 20 18M8.5 16 20 6" /></>,
  carpentry: <><path d="m14 4 6 6-3 3-6-6ZM11 7l-7.5 7.5a2 2 0 0 0 0 2.8l3.2 3.2a2 2 0 0 0 2.8 0L17 13" /></>,
  'carpentry-and-interior-finishing': <><path d="m14 4 6 6-3 3-6-6ZM11 7l-7.5 7.5a2 2 0 0 0 0 2.8l3.2 3.2a2 2 0 0 0 2.8 0L17 13" /></>,
  security: <><path d="M12 3 5 6v5.5c0 4.5 3 8 7 9.5 4-1.5 7-5 7-9.5V6Z" /><path d="m9 12 2.2 2.2L15.5 10" /></>,
  'professional-services': <><rect x="3.5" y="7" width="17" height="12.5" rx="2" /><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17" /></>,
  'business-services': <><path d="M4 20V9l5-3v14M9 20V4l7 4v12M16 20v-8h4v8M3 20h18" /></>,
  'real-estate': <><path d="M3.5 20V10l6-5 6 5v10M15.5 20V8.5l5 3V20M3 20h18M8 14h3" /></>,
};

export function CategoryIcon({ slug, ...props }: IconProps & { slug: string }) {
  const paths = CATEGORY_PATHS[slug] ?? CATEGORY_PATHS[slug.split('-')[0] ?? ''];
  return paths ? <Stroke {...props}>{paths}</Stroke> : <SparkIcon {...props} />;
}
