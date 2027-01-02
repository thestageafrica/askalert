/**
 * Every button of a WhatsApp template must open a page that exists. template-buttons.test-data.json is a copy of what Meta has (live) and of
 * our registry (ours), because a test never reads production: after a Sync now that changed a button, copy it again with the query in it.
 * The pages are looked up in the source always, and in the built site (apps/web/out) when there is one.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { onRequest } from '../../functions/app/request';
import { safeNextPath } from './auth/safe-next';
import data from './template-buttons.test-data.json';

const WEB = join(__dirname, '../..');
const ID = '3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17';
const HOSTS = ['https://www.askalert.com', 'https://askalert.com'];
const inSource = (path: string) => existsSync(join(WEB, 'src/app', path, 'page.tsx'));
const inBuild = (path: string) => existsSync(join(WEB, 'out', path, 'index.html'));

/** Follows our own redirect, as Cloudflare does, and gives the address where it ends. */
function follow(address: string): URL {
  let url = new URL(address);
  for (let hops = 0; hops < 3; hops += 1) {
    if (!/^\/app\/request\/?$/.test(url.pathname)) return url;
    url = new URL(onRequest({ request: new Request(url) }).headers.get('location') ?? '', url);
  }
  throw new Error(`redirect loop at ${address}`);
}

type Buttons = { name: string; buttons: string[] };
const registry: Buttons[] = data.templates.map((t) => ({ name: t.name, buttons: [...(t.approved ? t.live : []), ...t.ours] }));
/** The templates still to submit, as the sheet for Meta's form has them: one "### n. `name`" part each, with a table of buttons. */
const sheet: Buttons[] = readFileSync(join(WEB, '../../docs/META_TEMPLATE_SHEET.md'), 'utf8')
  .split(/^### \d+\. /m)
  .slice(1)
  .map((part) => ({
    name: /^`(\w+)`/.exec(part)?.[1] ?? '',
    buttons: [...part.matchAll(/\| Visit website, (?:dynamic|static) \| `([^`]+)`/g)].map((m) => m[1] ?? ''),
  }));

const missing = (templates: Buttons[], exists: (path: string) => boolean) =>
  templates.flatMap((t) =>
    t.buttons.flatMap((button) => {
      const url = follow(button.replace('{{1}}', ID));
      const ok = HOSTS.includes(url.origin) && exists(url.pathname) && (!button.includes('{{1}}') || url.search.includes(ID));
      return ok ? [] : [`${t.name}: ${button}`];
    }),
  );

describe('the button of every WhatsApp template', () => {
  it('covers every approved template', () => {
    expect(data.templates.filter((t) => t.approved).length).toBeGreaterThanOrEqual(33);
    expect(data.templates.flatMap((t) => t.live)).toContain('https://www.askalert.com/app/request');
  });
  it('covers the 20 templates of the sheet, with the buttons our registry has', () => {
    expect(sheet.length).toBe(20);
    for (const t of sheet) expect(t.buttons, t.name).toEqual(data.templates.find((x) => x.name === t.name)?.ours);
  });
  it('opens a page that exists', () => expect(missing([...registry, ...sheet], inSource)).toEqual([]));
  it.runIf(existsSync(join(WEB, 'out/index.html')))('opens a page that is in the built site', () => expect(missing([...registry, ...sheet], inBuild)).toEqual([]));
  it('notices a page that does not exist', () => {
    expect(inSource('/app/request/')).toBe(false);
    expect(inSource('/app/requests/')).toBe(true);
  });
});

describe('/app/request', () => {
  for (const host of HOSTS) {
    for (const path of ['/app/request', '/app/request/']) {
      it(`opens the request or the list, on the same site: ${host}${path}`, () => {
        expect(follow(`${host}${path}`).href).toBe(`${host}/app/requests/`);
        expect(follow(`${host}${path}?id=${ID}`).href).toBe(`${host}/app/request/open/?id=${ID}`);
        expect(follow(`${host}${path}?id=${ID}&utm_source=wa`).href).toBe(`${host}/app/request/open/?id=${ID}&utm_source=wa`);
        expect(follow(`${host}${path}?from=wa`).href).toBe(`${host}/app/requests/?from=wa`);
      });
    }
  }
  it('never leaves the site, whatever the id says', () => {
    for (const id of ['https://evil.test', '//evil.test', '%0d%0alocation:evil', '']) expect(follow(`${HOSTS[0]}/app/request?id=${id}`).pathname).toBe('/app/requests/');
  });
  it('is where a signed-out person lands after signing in', () => {
    for (const from of ['/app/request', `/app/request?id=${ID}`]) {
      const to = follow(`${HOSTS[0]}${from}`);
      expect(safeNextPath(`${to.pathname}${to.search}`)).toBe(`${to.pathname}${to.search}`);
    }
  });
});
