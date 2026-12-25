/**
 * Travel & Tour lists services that already live in other categories; it has none of its own in the
 * published catalog, so no catalog version has to change. The database holds the real switches and
 * booking kinds (migration 250) and refuses on its own; this only decides what is shown and asked.
 */
export const TRAVEL_TOUR = {
  slug: 'travel-tour',
  name: 'Travel & Tour',
  links: [{ categorySlug: 'auto-services', serviceSlug: 'airport-transfer', name: 'Airport pickup and transfer' }],
} as const;

export type BookingKind = 'on_site_job' | 'scheduled_service';
export type ServiceSwitches = Readonly<Record<string, boolean>>;

const SWITCHED = new Set<string>(TRAVEL_TOUR.links.map((l) => `${l.categorySlug}/${l.serviceSlug}`));
let switches: ServiceSwitches = {};
const listeners = new Set<() => void>();

/** Changes when the switches change, so a screen can redraw. */
export function getServiceSwitchKey(): string {
  return JSON.stringify(switches);
}

export function subscribeServiceSwitches(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Null or anything unreadable means every switched service is off. */
export function setServiceSwitches(value: unknown): void {
  switches =
    value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, on]) => [key, on === true]))
      : {};
  listeners.forEach((listener) => listener());
}

export function isServiceOffered(categorySlug: string | null | undefined, serviceSlug: string): boolean {
  const key = `${categorySlug}/${serviceSlug}`;
  return !SWITCHED.has(key) || switches[key] === true;
}

export function bookingKindOf(categorySlug: string | null | undefined, serviceSlug: string | undefined): BookingKind {
  return SWITCHED.has(`${categorySlug}/${serviceSlug}`) ? 'scheduled_service' : 'on_site_job';
}

/** The links a buyer sees under Travel & Tour. Empty while the category or the service is off. */
export function travelLinks(): ReadonlyArray<(typeof TRAVEL_TOUR.links)[number]> {
  if (switches[TRAVEL_TOUR.slug] !== true) return [];
  return TRAVEL_TOUR.links.filter((l) => isServiceOffered(l.categorySlug, l.serviceSlug));
}

export type SwitchRpcClient = { rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }> };

/** Reads the switches. A failed read keeps what was last read. */
export async function syncServiceSwitches(client: SwitchRpcClient): Promise<void> {
  const { data, error } = await client.rpc('public_service_switches');
  if (!error) setServiceSwitches(data);
}
