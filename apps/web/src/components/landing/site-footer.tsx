'use client';

/**
 * The public footer (H22 section 8): AskAlert, Product, Trust and Contact. The contact column shows only what staff typed in Admin,
 * Settings, Website, and is left out when every field is empty. The newsletter box shows only while newsletter_enabled is on.
 */
import Link from '../site/site-link';
import { Logo } from '@askalert/ui';
import { formatPhone, useWebsite, whatsappDigits, whatsappLink, type WebsiteContact } from '../../lib/website';
import { ChannelLink } from '../public/channel-link';
import { NewsletterForm } from '../site/newsletter-form';
import { extraLinks, useSiteExtras } from '../../lib/site-extras';

const LINK = 'inline-flex min-h-11 items-center text-[15px] text-surface/75 transition hover:text-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 rounded';
const HEAD = 'text-xs font-extrabold uppercase tracking-[0.18em] text-orange-400';

const SOCIALS: { key: keyof WebsiteContact; label: string }[] = [
  { key: 'instagram', label: 'Instagram' },
  { key: 'x', label: 'X' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'youtube', label: 'YouTube' },
];

export function SiteFooter() {
  const site = useWebsite();
  // Import, Export and Blog are linked only while a super admin has their pages on.
  const extras = extraLinks(useSiteExtras());
  const c = site?.contact ?? {};
  const digits = whatsappDigits(site);
  const socials = SOCIALS.filter((s) => c[s.key]);
  const contactRows = [
    c.whatsapp || digits ? <a key="wa" href={whatsappLink(digits, site?.hero_message ?? 'Hi AskAlert, I need help.')} target="_blank" rel="noopener noreferrer" className={LINK}>WhatsApp {c.whatsapp ? formatPhone(c.whatsapp) : ''}</a> : null,
    c.phone ? <a key="ph" href={`tel:${c.phone}`} className={LINK}>Call {formatPhone(c.phone)}</a> : null,
    c.support_email ? <a key="em" href={`mailto:${c.support_email}`} className={LINK}>{c.support_email}</a> : null,
    c.office_address ? <p key="ad" className="py-2 text-[15px] text-surface/75">{c.office_address}</p> : null,
    c.opening_hours ? <p key="oh" className="py-1 text-[15px] text-surface/75">{c.opening_hours}</p> : null,
    c.reply_time ? <p key="rt" className="py-1 text-[15px] text-surface/75">{c.reply_time}</p> : null,
  ].filter(Boolean);
  const year = new Date().getFullYear();

  return (
    <footer className="relative overflow-hidden bg-navy-950 text-surface">
      <div aria-hidden className="pointer-events-none absolute -bottom-40 left-1/3 size-[32rem] rounded-full bg-orange-500/10 blur-[120px]" />
      <div className="relative mx-auto w-full max-w-7xl px-4 pb-8 pt-16 sm:px-6 lg:px-8">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.3fr]">
          <div>
            <Link href="/" aria-label="AskAlert home" className="inline-flex min-h-11 items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400">
              <Logo variant="reversed" className="h-8 w-auto" width={120} height={32} />
            </Link>
            <p className="mt-4 text-lg font-extrabold text-surface">Ask. Alert. Delivered.</p>
            <p className="mt-1 text-[15px] text-surface/70">Lagos, Nigeria</p>
            {site?.newsletter ? <div className="mt-6 max-w-sm"><NewsletterForm source="footer" /></div> : null}
          </div>
          <nav aria-label="Product">
            <p className={HEAD}>Product</p>
            <ul className="mt-3">
              <li><Link href="/how-it-works/" className={LINK}>How it works</Link></li>
              <li><Link href="/plans/" className={LINK}>Plans</Link></li>
              <li><Link href="/#vendors" className={LINK}>For vendors</Link></li>
              {/* Made by Cloudflare functions, not by this app: plain links. */}
              {extras.map((l) => <li key={l.href}><a href={l.href} className={LINK}>{l.label === 'Blog' ? 'Blog' : `Ivy Club ${l.label}`}</a></li>)}
            </ul>
          </nav>
          <nav aria-label="Trust">
            <p className={HEAD}>Trust</p>
            <ul className="mt-3">
              <li><Link href="/terms/" className={LINK}>Terms</Link></li>
              <li><Link href="/privacy/" className={LINK}>Privacy</Link></li>
              <li><Link href="/#get-app" className={LINK}>Install AskAlert</Link></li>
              <li><Link href="/contact/" className={LINK}>Contact</Link></li>
            </ul>
          </nav>
          {contactRows.length || socials.length ? (
            <div>
              <p className={HEAD}>Contact</p>
              <div className="mt-3 flex flex-col">{contactRows}</div>
              {socials.length ? (
                <ul className="mt-3 flex flex-wrap gap-x-4">
                  {socials.map((s) => <li key={s.key}><a href={String(c[s.key])} target="_blank" rel="noopener noreferrer" className={LINK}>{s.label}</a></li>)}
                  <li><ChannelLink src="website" className={LINK}>WhatsApp Channel</ChannelLink></li>
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="mt-14 flex flex-col gap-2 border-t border-surface/10 pt-6 text-[13px] text-surface/60 sm:flex-row sm:justify-between">
          <p>© {year} {c.legal_name ?? 'AskAlert Technologies Limited'}{c.rc_number ? ` · ${c.rc_number}` : ''}</p>
          <p>Verified vendors · Lagos, Nigeria</p>
        </div>
      </div>
    </footer>
  );
}
