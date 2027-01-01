'use client';

import { MyId } from '../app/my-id';
import { useEffect, useState } from 'react';
import { Button, Container } from '@askalert/ui';
import { getSeedSitePage, type ContactPageContent, type PublicPageHeader } from '@askalert/db';
import { formatPhone, useWebsite, whatsappDigits, whatsappLink } from '../../lib/website';
import { SiteChrome } from '../site/site-chrome';
import { ClockIcon, MailIcon, PhoneIcon, PinIcon, WhatsAppIcon } from '../site/icons';
import { loadPublicSitePage } from '../../lib/site-pages';
import { SiteFooter } from '../landing/site-footer';
import { SiteHeader } from '../landing/site-header';
import { PublicPageHero } from './public-page-hero';

export function ContactPageView() {
  const [header, setHeader] = useState<PublicPageHeader>(() => getSeedSitePage('header'));
  const [page, setPage] = useState<ContactPageContent>(() => getSeedSitePage('contact'));

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadPublicSitePage('header'), loadPublicSitePage('contact')]).then(
      ([nextHeader, nextPage]) => {
        if (cancelled) {
          return;
        }
        setHeader(nextHeader);
        setPage(nextPage);
        document.title = `${nextPage.metaTitle} | AskAlert`;
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const site = useWebsite();
  const c = site?.contact ?? {};
  const digits = whatsappDigits(site);
  const whatsappUrl = whatsappLink(digits, page.whatsappPrefill);
  // The DRAFT notice follows the contact_draft_banner switch (on by default); the page content's own flag only while it cannot be read.
  const draft = site ? site.draft_banner : page.draftBanner.enabled;
  const rows = [
    c.whatsapp ? { Icon: WhatsAppIcon, label: 'WhatsApp', value: formatPhone(c.whatsapp), href: whatsappUrl } : null,
    c.phone ? { Icon: PhoneIcon, label: 'Phone', value: formatPhone(c.phone), href: `tel:${c.phone}` } : null,
    c.support_email ? { Icon: MailIcon, label: 'Email', value: c.support_email, href: `mailto:${c.support_email}` } : null,
    c.office_address ? { Icon: PinIcon, label: 'Office', value: c.office_address, href: null } : null,
    c.opening_hours || c.reply_time ? { Icon: ClockIcon, label: 'Hours', value: [c.opening_hours, c.reply_time].filter(Boolean).join('. '), href: null } : null,
  ].filter((r): r is NonNullable<typeof r> => r !== null);

  return (
    <div data-site-root className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <PublicPageHero
        header={header}
        eyebrow={page.eyebrow}
        title={page.title}
        description={page.description}
      />
      <main id="main" className="pb-16 sm:pb-20">
        <Container width="md" className="pt-10 sm:pt-12">
          {draft ? (
            <div
              role="status"
              className="mb-8 rounded-2xl border border-warning/40 bg-warning/15 px-4 py-3 text-sm text-foreground"
            >
              <p className="font-extrabold tracking-wide text-orange-700 dark:text-orange-400">
                {page.draftBanner.title}
              </p>
              <p className="mt-1 text-muted-foreground">{page.draftBanner.body}</p>
            </div>
          ) : null}

          <div className="space-y-5 text-base leading-relaxed text-muted-foreground">
            {page.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            <MyId />
            {rows.length ? (
              <ul className="grid gap-3 sm:grid-cols-2">
                {rows.map(({ Icon, label, value, href }) => (
                  <li key={label} className="flex gap-3 rounded-2xl border border-border/70 bg-card p-4">
                    <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-orange-500/12 text-orange-text"><Icon size={22} /></span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</span>
                      {href ? <a href={href} target={href.startsWith('https://') ? '_blank' : undefined} rel="noopener noreferrer" className="inline-flex min-h-11 items-center break-all font-bold text-foreground underline decoration-orange-500 decoration-2 underline-offset-4">{value}</a> : <span className="block pt-1 font-semibold text-foreground">{value}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {digits ? (
              <Button href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                {page.ctaLabel}
              </Button>
            ) : null}
            {c.legal_name ? <p className="text-sm">{c.legal_name}{c.rc_number ? `, ${c.rc_number}` : ''}</p> : page.companyLine ? <p className="text-sm">{page.companyLine}</p> : null}
          </div>
        </Container>
      </main>
      <SiteFooter />
      <SiteChrome />
    </div>
  );
}
