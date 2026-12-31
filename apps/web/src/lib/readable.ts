/**
 * One place that turns a request, a lead or a booking into words a person can read. The stored text is never changed: a request made on
 * WhatsApp is kept as "home-care · apartment · 3 units of AC servicing · 2026-12-20 · lagos:lekki-phase-1", and this reads it back.
 */
import { findCatalogSeedBySlug, getActiveCatalogVersion, listCatalogSeeds, quantityPhrase } from '@askalert/catalog';
import { titleFromSlug } from '@askalert/core';
import { getActiveGeo, getActiveGeoVersion, listGeoSeedNodes } from '@askalert/geo';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
const ISO = /\b(20\d\d-\d\d-\d\d)(?:[T ]?(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?\s?(Z|[+-]\d\d:?\d\d)?)?(?![\d-])/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const PLACE = /(^|[\s,(])([a-z]{3,}(?:-[a-z]+)*):([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?![\w:-])/g;

let names: { key: string; words: Map<string, string>; places: Map<string, string> } | null = null;

/** Every slug that has a name. Built again when the published catalog or the places change. */
function known(): NonNullable<typeof names> {
  const key = `${getActiveCatalogVersion()}:${getActiveGeoVersion()}`;
  if (names?.key === key) return names;
  const words = new Map<string, string>();
  for (const seed of listCatalogSeeds()) {
    for (const row of [...seed.services, ...seed.types]) if (!words.has(row.slug)) words.set(row.slug, row.name);
    words.set(seed.category_slug, seed.category_name);
  }
  names = { key, words, places: new Map((getActiveGeo()?.nodes ?? listGeoSeedNodes()).map((n) => [n.slug, n.name])) };
  return names;
}

/** "lagos:lekki-phase-1" or "lekki-phase-1" as "Lekki Phase 1". Null when there is no area. */
export function areaLabel(slug: string | null | undefined): string | null {
  const bare = slug?.trim().replace(/^[a-z-]+:/, '');
  if (!bare) return null;
  return known().places.get(bare) ?? (SLUG.test(bare) || bare === bare.toLowerCase() ? titleFromSlug(bare) : bare);
}

/** The catalog's name for a category, never the slug. */
export function categoryLabel(slug: string | null | undefined, given?: string | null): string {
  const own = given?.trim();
  const found = slug ? findCatalogSeedBySlug(slug)?.category_name : undefined;
  if (found) return found;
  if (own && own !== own.toLowerCase()) return own;
  const words = slug || own;
  return words ? sentence(words.replace(/[-_]+/g, ' ')) : 'Service';
}

const sentence = (text: string) => titleFromSlug(text.charAt(0).toUpperCase() + text.slice(1)).replace(/ ([A-Z])(?=[a-z])/g, (m) => m.toLowerCase());

/** A stored date in plain words. A time with a zone is read in Lagos; one without a zone is already Lagos time. */
export function writtenDate(iso: string, withWeekday = false): string | null {
  const m = /^(20\d\d-\d\d-\d\d)(?:[T ](\d\d:\d\d)(?::\d\d(?:\.\d+)?)?\s?(Z|[+-]\d\d:?\d\d)?)?$/.exec(iso.trim());
  if (!m) return null;
  const [, day, time, zone] = m;
  const at = new Date(time ? `${day}T${time}:00${zone ? (zone === 'Z' ? zone : zone.replace(/^([+-]\d\d):?(\d\d)$/, '$1:$2')) : '+01:00'}` : `${day}T12:00:00+01:00`);
  if (Number.isNaN(at.getTime())) return null;
  const date = at.toLocaleDateString('en-GB', { ...(withWeekday ? { weekday: 'short' as const } : {}), day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }).replace(',', '');
  return time ? `${date}, ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })}` : date;
}

/** "Fri 1 Jan, 16:00", in Lagos. Null when there is no time to show. */
export function visitTime(iso: string | null | undefined): string | null {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  const zone = { timeZone: 'Africa/Lagos' } as const;
  const day = at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...zone }).replace(',', '');
  return `${day}, ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...zone })}`;
}

const DROP = /^(?:mode|budget|max(?:imum)? budget|[a-z]+_id)\b\s*(?::|up to|not set|$)|^(?:no services|category|type|location tbd|date tbd)$/i;

/** One part of a line. Null when it says nothing a person needs. */
function cleanPart(raw: string): { text: string; date: boolean } | null {
  let part = raw.replace(UUID, '').trim();
  // Older requests lost their date to the phone number filter: there is nothing left to show.
  if (!part || DROP.test(part) || LOST_DATE.test(part)) return null;
  const date = /^20\d\d-\d\d-\d\d/.test(part);
  const { words, places } = known();
  const whole = words.get(part) ?? places.get(part);
  if (whole) return { text: whole, date: false };
  if (SLUG.test(part) && !date) return { text: titleFromSlug(part), date: false };
  part = part
    .replace(PLACE, (all, before: string, state: string, area: string) => (state === 'lagos' || places.has(state) ? `${before}${areaLabel(area) ?? area}` : all))
    .replace(/[a-z0-9]+(?:-[a-z0-9]+)+/g, (slug) => words.get(slug) ?? places.get(slug) ?? slug)
    .replace(ISO, (all) => writtenDate(all.trim()) ?? all)
    .replace(/\s{2,}/g, ' ')
    .trim();
  return part ? { text: part, date } : null;
}

const LOST_DATE = /^(?:(?:needed|when|date|start)[^:]*:\s*)?\[number hidden\](?::\d\d)?$/i;

/** The request as short lines: no internal words, no slugs, no raw dates, no empty bullets. */
export function summaryLines(raw: string | null | undefined): string[] {
  const text = (raw ?? '').replace(/^\s*please confirm your ask:\s*/i, '');
  const out: string[] = [];
  for (const line of text.split(/\n+|\s*•\s*/)) {
    const parts = line.replace(/^[\s*-]+(?=\S)/, '').split(/\s+·\s+/).map(cleanPart).filter((p) => p !== null);
    if (parts.length === 0) continue;
    // A line with a stored date in it is WhatsApp's one long line: each part gets a line of its own.
    const long = parts.length > 3 || parts.some((p) => p.date);
    if (!long) out.push(parts.map((p) => p.text).join(' · '));
    else {
      const head = parts.length > 3 ? parts.splice(0, 2).map((p) => p.text) : [];
      if (head.length) out.push([...new Set(head)].join(' · '));
      out.push(...parts.map((p) => (p.date ? `Needed: ${p.text}` : p.text)));
    }
  }
  return [...new Set(out)];
}

/** The value after "Label:" on one line of the request, or null. */
export function summaryField(raw: string | null | undefined, label: string): string | null {
  const start = `${label.toLowerCase()}:`;
  return summaryLines(raw).find((line) => line.toLowerCase().startsWith(start))?.slice(start.length).trim() || null;
}

/** Can this be shown as a title as it is? */
export function isReadable(title: string | null | undefined, categorySlug?: string | null): title is string {
  const text = title?.trim() ?? '';
  if (text.length < 3 || text.length > 140 || /[•\n]|please confirm|\b20\d\d-\d\d|\bmode:|\[[a-z ]*hidden\]/i.test(text)) return false;
  if (new RegExp(PLACE.source).test(text) || text.split(/\s*·\s*/).some((part) => SLUG.test(part))) return false;
  const bare = categorySlug?.replace(/-/g, ' ');
  return !bare || (text !== bare && text !== `${bare} request`);
}

type Item = { serviceSlug?: string; serviceName?: string; quantity?: number | null };

/** "20 units of AC servicing", with "+ 1 more" when there are others. */
export function itemsTitle(items: readonly Item[] | undefined, categorySlug: string | null | undefined): string | null {
  const [first, ...rest] = (items ?? []).filter((i) => i.serviceSlug || i.serviceName);
  if (!first) return null;
  const slug = first.serviceSlug ?? '';
  const name = known().words.get(slug) ?? (first.serviceName && !SLUG.test(first.serviceName) ? first.serviceName : titleFromSlug(slug || first.serviceName || ''));
  return `${quantityPhrase(categorySlug, slug, first.quantity ?? 1, name)}${rest.length ? ` + ${rest.length} more` : ''}`;
}

/** The title everywhere: the buyer's own when it reads well, else what they asked for, else the category's name. */
export function readableTitle(from: { title?: string | null; items?: readonly Item[]; summary?: string | null; categorySlug?: string | null; categoryName?: string | null }): string {
  const { title, categorySlug } = from;
  if (isReadable(title, categorySlug)) return title.trim();
  const items = itemsTitle(from.items, categorySlug);
  if (items) return items;
  const category = categoryLabel(categorySlug, from.categoryName);
  const lines = summaryLines(from.summary ?? title).filter((l) => !/^[A-Z][A-Za-z ]{1,30}: /.test(l));
  // The first line names the category and the kind of place; the second says what is wanted.
  const wanted = lines.find((l, i) => / of |×/.test(l) && i < 3) ?? (lines[0]?.startsWith(category) ? lines[1] : lines[0]);
  if (wanted && !/,\s*Lagos$/.test(wanted) && isReadable(wanted, categorySlug)) return wanted;
  return category;
}
