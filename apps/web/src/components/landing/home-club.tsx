'use client';

import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { Container } from '@askalert/ui';

const path = z.string().regex(/^\/(?!\/)/);
const schema = z.object({
  import: z.object({ page: z.boolean(), items: z.array(z.object({ href: path, name: z.string(), picture: path.nullable(), price: z.string(), line: z.string(), percent: z.number(), closes: z.string() })) }),
  export: z.object({ page: z.boolean(), open: z.boolean(), items: z.array(z.object({ href: path, name: z.string(), picture: path.nullable() })) }),
});
export type HomeClub = z.infer<typeof schema>;
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

function Head({ id, title, line, href, link }: { id: string; title: string; line: string; href: string | null; link: string }) {
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 id={id} className="text-2xl font-extrabold text-foreground lg:text-3xl">{title}</h2>
        {/* These pages are made by a Cloudflare function, not by this app, so they are plain links. */}
        {href ? <a href={href} className={`inline-flex min-h-11 shrink-0 items-center text-sm font-bold text-orange-text ${FOCUS}`}>{link}</a> : null}
      </div>
      <p className="mt-1 text-muted-foreground">{line}</p>
    </>
  );
}

const Picture = ({ src, className }: { src: string | null; className: string }) => (src
  ? <img src={src} alt="" loading="lazy" decoding="async" className={`bg-card-muted object-cover ${className}`} />
  : <span aria-hidden className={`block bg-gradient-to-br from-navy-900 to-navy-700 ${className}`} />);

export function HomeClubView({ data }: { data: HomeClub }) {
  const shipments = data.import.items;
  const products = data.export.items;
  if (!shipments.length && !products.length) return null;
  return (
    <div className="bg-background">
      <Container width="xl">
        <div className="space-y-12 py-12 lg:py-16">
          {shipments.length ? (
            <section aria-labelledby="home-import">
              <Head id="home-import" title="Ivy Club Import" line="Join others, buy together, pay one price per unit." href={data.import.page ? '/import/' : null} link="See shipments" />
              <ul className="mt-5 grid grid-cols-1 gap-3 lg:grid-cols-2">
                {shipments.map((item) => (
                  <li key={item.href + item.name}><a href={item.href} className={`flex items-center gap-3 rounded-3xl border border-border bg-card p-3 hover:border-orange-500 ${FOCUS}`}>
                    <Picture src={item.picture} className="size-[72px] shrink-0 rounded-2xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm font-extrabold text-foreground">{item.name}</span>
                      <span className="mt-0.5 block text-sm font-bold text-foreground">{item.price}</span>
                      {item.line ? <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-border"><span className="block h-full rounded-full bg-orange-500" style={{ width: `${item.percent}%` }} /></span> : null}
                      <span className="mt-1 block text-xs text-muted-foreground">{item.line}</span>
                    </span>
                  </a></li>
                ))}
              </ul>
            </section>
          ) : null}
          {products.length ? (
            <section aria-labelledby="home-export">
              <Head id="home-export" title="Ivy Club Export" line={`Nigerian products for buyers abroad.${data.export.open ? '' : ' Coming soon.'}`} href={data.export.page ? '/export/' : null} link="See products" />
              <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {products.map((item) => (
                  <li key={item.href + item.name} className="min-w-0"><a href={item.href} className={`block rounded-2xl ${FOCUS}`}>
                    <Picture src={item.picture} className="h-28 w-full rounded-2xl sm:h-36" />
                    <span className="mt-2 line-clamp-2 break-words text-sm font-bold text-foreground">{item.name}</span>
                  </a></li>
                ))}
              </ul>
            </section>
          ) : null}
          <a href="/app/" className={`flex min-h-12 w-full items-center justify-center rounded-full bg-orange-500 px-6 text-center text-sm font-bold text-navy-900 hover:bg-orange-400 sm:mx-auto sm:w-fit ${FOCUS}`}>Open the app to join or order</a>
        </div>
      </Container>
    </div>
  );
}

/** Asked for only when a visitor scrolls near it, and answered from Cloudflare's cache. Shows nothing while its switch is off. */
export function HomeClub() {
  const place = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<HomeClub | null>(null);
  useEffect(() => {
    if (!place.current) return;
    const watch = new IntersectionObserver((seen) => {
      if (!seen.some((entry) => entry.isIntersecting)) return;
      watch.disconnect();
      void fetch('/export/home.json').then((res) => (res.ok ? res.json() : null)).then((raw: unknown) => { const read = schema.safeParse(raw); if (read.success) setData(read.data); }).catch(() => undefined);
    }, { rootMargin: '1200px' });
    watch.observe(place.current);
    return () => watch.disconnect();
  }, []);
  return <div ref={place} className="min-h-px">{data ? <HomeClubView data={data} /> : null}</div>;
}
