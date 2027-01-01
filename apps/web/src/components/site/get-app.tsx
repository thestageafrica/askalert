'use client';

/**
 * #get-app. The store badges say Coming soon and cannot be tapped. The main button opens the way to install from the browser.
 * The "tell me when the apps launch" box shows only while the newsletter switch is on (it joins the same list, source app_launch).
 * The QR code, on computers only, points at askalert.com/#get-app; it is a file made by scripts/site-qr.mjs, checked by a reader.
 */
import { OPEN_INSTALL_EVENT, useInstallWay } from '../../lib/install';
import type { Website } from '../../lib/website';
import { AndroidIcon, AppleIcon, CheckIcon, DownloadIcon } from './icons';
import { NewsletterForm } from './newsletter-form';
import { Reveal, SectionHead } from './reveal';

function StoreBadge({ Icon, store }: { Icon: typeof AppleIcon; store: string }) {
  return (
    <div aria-label={`${store}: coming soon`} role="img" className="flex min-h-14 items-center gap-3 rounded-2xl border border-surface/15 bg-surface/[0.04] px-4 opacity-80">
      <Icon size={26} className="text-surface" />
      <span className="leading-tight">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-surface/70">Coming soon</span>
        <span className="block text-[15px] font-extrabold text-surface">{store}</span>
      </span>
    </div>
  );
}

export function GetApp({ site }: { site: Website | null | undefined }) {
  const way = useInstallWay();
  const installed = way === 'installed';
  return (
    <Reveal id="get-app" labelledBy="get-app-title" className="bg-background py-20 sm:py-28">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="relative overflow-hidden rounded-[2rem] bg-navy-950 p-7 text-surface sm:p-12 lg:p-14">
          <div aria-hidden className="pointer-events-none absolute -left-24 -top-24 size-96 rounded-full bg-orange-500/20 blur-[110px]" />
          <div aria-hidden className="pointer-events-none absolute -bottom-32 right-0 size-96 rounded-full bg-chart-2/25 blur-[110px]" />
          <div className="relative grid gap-10 lg:grid-cols-[1.3fr_1fr] lg:items-center">
            <div>
              <SectionHead id="get-app-title" eyebrow="Get the app" tone="dark" title="Get the AskAlert app" lead="Install it from your browser in a few seconds. It is free, needs no app store, and opens like any other app." />
              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                {installed ? (
                  <p className="inline-flex min-h-12 items-center gap-2 font-bold text-surface"><CheckIcon size={20} className="text-success" />AskAlert is installed on this device.</p>
                ) : (
                  <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(OPEN_INSTALL_EVENT))} className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-full bg-gradient-to-r from-orange-500 to-orange-400 px-7 text-base font-extrabold text-navy-900 shadow-[0_14px_34px_-12px_var(--glow-orange-strong)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface focus-visible:ring-offset-2 focus-visible:ring-offset-navy-950">
                    <DownloadIcon size={20} />Install now from your browser
                  </button>
                )}
              </div>
              <div className="mt-6 grid max-w-md grid-cols-2 gap-3">
                <StoreBadge Icon={AndroidIcon} store="Google Play" />
                <StoreBadge Icon={AppleIcon} store="App Store" />
              </div>
              {site?.newsletter ? <div className="mt-8 max-w-md"><NewsletterForm source="app_launch" label="Tell me when the apps launch" button="Tell me" /></div> : null}
            </div>
            <div className="hidden justify-center lg:flex">
              <figure className="rounded-[1.75rem] bg-surface p-5 text-center shadow-[0_30px_70px_-30px_rgba(0,0,0,0.8)]">
                <img src="/site-shots/get-app-qr.svg" alt="QR code that opens askalert.com on your phone" width={184} height={184} loading="lazy" className="size-46" />
                <figcaption className="mt-3 max-w-44 text-sm font-bold text-navy-900">Scan with your phone camera to open AskAlert there</figcaption>
              </figure>
            </div>
          </div>
        </div>
      </div>
    </Reveal>
  );
}
