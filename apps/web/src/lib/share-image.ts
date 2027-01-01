/**
 * The share pictures made by `pnpm og:build` (scripts/og-build.mjs): 1200 x 630 PNG files with a version in the name, so a share
 * site never keeps an old picture after a change. Every public page names one.
 */
export type ShareVariant = 'default' | 'plans' | 'how-it-works' | 'blog';

const ALT: Record<ShareVariant, string> = {
  default: 'AskAlert: Tell AskAlert what you need. Verified vendors in Lagos. Compare offers. Choose who to hire.',
  plans: 'AskAlert plans that start free',
  'how-it-works': 'How AskAlert works: ask, compare offers, choose',
  blog: 'From the AskAlert blog',
};

export function shareImage(variant: ShareVariant): { url: string; width: number; height: number; alt: string; type: string } {
  return { url: `/og/${variant}-v2.png`, width: 1200, height: 630, alt: ALT[variant], type: 'image/png' };
}
