'use client';

/**
 * Ivy Club on the homepage: a few Import shipments and Export products, from /export/home.json (made by a Cloudflare function,
 * cached there). Each side shows only while its homepage switch is on and it has items; a "See all" link shows only while that
 * side's own page is on. Nothing here is a price AskAlert sets: the words and amounts come from the file as they are.
 */
import { cn } from '@askalert/ui';
import { useSiteExtras, type HomeClub as ClubData } from '../../lib/site-extras';
import { ArrowRightIcon } from '../site/icons';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 focus-visible:ring-offset-navy-950';

function SideHead({ id, title, line, href, link }: { id: string; title: string; line: string; href: string | null; link: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h3 id={id} className="text-xl font-extrabold tracking-tight text-surface sm:text-2xl">{title}</h3>
        <p className="mt-1 text-[15px] text-surface/70">{line}</p>
      </div>
      {/* These pages are made by a Cloudflare function, not by this app, so they are plain links. */}
      {href ? (
        <a href={href} className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-full px-1 text-sm font-bold text-orange-400 hover:text-orange-500', FOCUS)}>
          {link} <ArrowRightIcon size={16} />
        </a>
      ) : null}
    </div>
  );
}

const Picture = ({ src, className }: { src: string | null; className: string }) =>
  src ? (
    <img src={src} alt="" loading="lazy" decoding="async" className={cn('bg-navy-800 object-cover', className)} />
  ) : (
    <span aria-hidden className={cn('block bg-gradient-to-br from-navy-800 to-navy-700', className)} />
  );

export function HomeClubView({ data }: { data: ClubData }) {
  const shipments = data.import.items;
  const products = data.export.items;
  if (!shipments.length && !products.length) return null;
  return (
    <section aria-labelledby="club-title" className="relative overflow-hidden bg-navy-950 py-20 text-surface sm:py-28">
      <div aria-hidden className="pointer-events-none absolute -right-40 -top-40 size-[34rem] rounded-full bg-[radial-gradient(circle,_var(--glow-orange),_transparent_65%)] opacity-50" />
      <div className="relative mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-orange-400">Ivy Club</p>
          <h2 id="club-title" className="mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-[2.6rem] sm:leading-[1.1]">Buy together. Sell in bulk.</h2>
          <p className="mt-4 text-base text-surface/75 sm:text-lg">Join a shipment with other buyers, or order Nigerian products in bulk. You join or order in the app.</p>
        </div>

        <div className={cn('mt-12 grid gap-10', shipments.length && products.length ? 'lg:grid-cols-2 lg:gap-12' : '')}>
          {shipments.length ? (
            <div aria-labelledby="home-import" role="group">
              <SideHead id="home-import" title="Ivy Club Import" line="Join others, buy together, pay one price per unit." href={data.import.page ? '/import/' : null} link="See shipments" />
              <ul className="mt-6 grid gap-3">
                {shipments.map((item) => (
                  <li key={item.href + item.name}>
                    <a href={item.href} className={cn('group flex items-center gap-4 rounded-3xl border border-surface/10 bg-surface/[0.04] p-3 transition hover:-translate-y-0.5 hover:border-orange-400/60 hover:bg-surface/[0.07]', FOCUS)}>
                      <Picture src={item.picture} className="size-20 shrink-0 rounded-2xl sm:size-24" />
                      <span className="min-w-0 flex-1 pr-1">
                        <span className="block break-words text-[15px] font-extrabold text-surface">{item.name}</span>
                        <span className="mt-0.5 block text-sm font-bold text-orange-400">{item.price}</span>
                        {item.line ? (
                          <span aria-hidden className="mt-3 block h-1.5 overflow-hidden rounded-full bg-surface/15">
                            <span className="block h-full rounded-full bg-orange-500" style={{ width: `${Math.min(100, Math.max(0, item.percent))}%` }} />
                          </span>
                        ) : null}
                        <span className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[13px] text-surface/70">
                          <span>{item.line}</span>
                          {item.closes ? <span>{item.closes}</span> : null}
                        </span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {products.length ? (
            <div aria-labelledby="home-export" role="group">
              <SideHead id="home-export" title="Ivy Club Export" line={`Nigerian products in bulk.${data.export.open ? '' : ' Coming soon.'}`} href={data.export.page ? '/export/' : null} link="See products" />
              <ul className="mt-6 grid grid-cols-2 gap-3 sm:gap-4">
                {products.map((item) => (
                  <li key={item.href + item.name} className="min-w-0">
                    <a href={item.href} className={cn('group block rounded-3xl border border-surface/10 bg-surface/[0.04] p-2 transition hover:-translate-y-0.5 hover:border-orange-400/60', FOCUS)}>
                      <Picture src={item.picture} className="aspect-[4/3] w-full rounded-2xl" />
                      <span className="mt-2 line-clamp-2 min-h-10 break-words px-1.5 pb-1 text-sm font-bold text-surface">{item.name}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <a href="/app/" className={cn('mt-12 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-orange-500 px-7 text-center text-[15px] font-extrabold text-navy-900 shadow-[0_14px_36px_-12px_var(--glow-orange-strong)] transition hover:bg-orange-400 sm:mx-auto sm:w-fit', FOCUS)}>
          Open the app to join or order <ArrowRightIcon size={18} />
        </a>
      </div>
    </section>
  );
}

/** Shows nothing until the file is read, and nothing while both sides are off. */
export function HomeClub() {
  const { club } = useSiteExtras();
  return club ? <HomeClubView data={club} /> : null;
}
