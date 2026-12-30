import type { GeoNode } from '@askalert/geo';
import { lagosToday, type BuyerRequestDraft } from './buyer-request';
import { shortDate } from './list-cards';

/** Places people ask for most at launch. Only the ones in the published list of places are shown. */
const POPULAR = ['Lekki Phase 1', 'Victoria Island', 'Ikoyi', 'Ajah', 'Chevron', 'Ikate', 'Oniru', 'Osapa'];

export function popularAreas(nodes: readonly GeoNode[]): Array<{ name: string; stateSlug: string; locationSlug: string }> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const stateOf = (node: GeoNode): GeoNode | null => {
    for (let at: GeoNode | undefined = node, i = 0; at && i < 6; i += 1) {
      if (at.level === 'state') return at;
      at = at.parentId ? byId.get(at.parentId) : undefined;
    }
    return null;
  };
  return POPULAR.flatMap((name) => {
    const node = nodes.find((n) => n.status === 'active' && !n.isStatewide && n.level !== 'state' && n.level !== 'country' && n.name.toLowerCase().startsWith(name.toLowerCase()));
    const state = node ? stateOf(node) : null;
    return node && state ? [{ name: node.name, stateSlug: state.slug, locationSlug: node.slug }] : [];
  });
}

const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function quickDays(today: string = lagosToday()): Array<{ label: string; date: string }> {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const days = [{ label: 'Today', date: today }, { label: 'Tomorrow', date: addDays(today, 1) }];
  // The next Saturday, unless that is already one of the first two.
  const toSaturday = (6 - weekday + 7) % 7;
  return toSaturday > 1 ? [...days, { label: 'Saturday', date: addDays(today, toSaturday) }] : [...days, { label: 'Next week', date: addDays(today, 7) }];
}

export const QUICK_TIMES = [{ label: 'Morning', time: '09:00' }, { label: 'Afternoon', time: '13:00' }, { label: 'Evening', time: '17:00' }] as const;

/** One kind line above the question, so the person knows how far along they are. Says only what is true. */
export function encouragement(index: number, total: number): string {
  const left = total - index - 1;
  if (index === 0) return 'It takes about two minutes.';
  if (left === 0) return 'Last look before it goes out.';
  if (left === 1) return 'Nearly there. One more question.';
  return index >= total / 2 ? 'More than half way.' : 'Good start.';
}

/** "Deep cleaning and Fumigation · started 24 Dec". The category stands in until a service is picked. */
export function draftTitle(draft: BuyerRequestDraft, categoryName: string, serviceName: (slug: string) => string | undefined): string {
  const names = draft.items.map((item) => serviceName(item.serviceSlug)).filter((name): name is string => Boolean(name));
  const more = names.length - 2;
  const what = names.length === 0 ? categoryName : names.length === 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  const started = shortDate(draft.startedAt ?? draft.updatedAt);
  return started ? `${what} · started ${started}` : what;
}
