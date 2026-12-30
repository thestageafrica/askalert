/**
 * Google Places (New), server side only. Nothing Google answers is stored or logged, except the place id a vendor picks.
 * Every request is counted by the database first (places_reserve), and is not made when the switch is off or the cap is reached.
 */
const BASE = 'https://places.googleapis.com/v1/';
const PLACE = /^[A-Za-z0-9_-]{10,255}$/;
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
export type PlacesDeps = { userId: string; key: string; fetch: typeof fetch; service: Rpc; asCaller: Rpc };
export type PlacesAnswer = { status: number; body: Record<string, unknown> };
type Sku = 'autocomplete' | 'id_only' | 'check' | 'search' | 'contact';

const no = (code: string, status = 200): PlacesAnswer => ({ status, body: { ok: false, code } });
const yes = (body: Record<string, unknown>): PlacesAnswer => ({ status: 200, body: { ok: true, ...body } });
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
/** The last ten digits: +234 803..., 0803... and 803... are the same number. */
const digits = (value: unknown): string => (typeof value === 'string' ? value.replace(/\D/g, '').slice(-10) : '');
/** Who else supplied the listing. Google asks for their names to be shown beside its own. */
const providers = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((a) => text((a as { provider?: unknown })?.provider, 80)).filter(Boolean) : [];

async function reserve(deps: PlacesDeps, sku: Sku): Promise<string | null> {
  const { data, error } = await deps.service('places_reserve', { p_sku: sku, p_user: deps.userId });
  const answer = data as { ok?: boolean; reason?: string } | null;
  return error ? 'failed' : answer?.ok ? null : answer?.reason ?? 'failed';
}

async function google(deps: PlacesDeps, path: string, mask: string, body?: Record<string, unknown>): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await deps.fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': deps.key, 'X-Goog-FieldMask': mask },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) await res.body?.cancel();
  return { status: res.status, data: res.ok ? ((await res.json()) as Record<string, unknown>) : {} };
}

/** A vendor types: up to five businesses in Nigeria, by name. */
async function suggest(input: Record<string, unknown>, deps: PlacesDeps): Promise<PlacesAnswer> {
  const words = text(input.text, 100);
  const session = text(input.session, 36);
  if (words.length < 3 || !SESSION.test(session)) return no('bad_input', 400);
  const stop = await reserve(deps, 'autocomplete');
  if (stop) return no(stop);
  const { status, data } = await google(deps, 'places:autocomplete', 'suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat', { input: words, sessionToken: session, includedRegionCodes: ['ng'] });
  if (status !== 200) return no('failed');
  type Line = { text?: unknown };
  const list = (Array.isArray(data.suggestions) ? data.suggestions : []) as { placePrediction?: { placeId?: unknown; structuredFormat?: { mainText?: Line; secondaryText?: Line } } }[];
  return yes({
    places: list.flatMap(({ placePrediction: p }) => (p && PLACE.test(String(p.placeId)) ? [{ id: p.placeId, name: text(p.structuredFormat?.mainText?.text, 120), where: text(p.structuredFormat?.secondaryText?.text, 160) }] : [])).slice(0, 5),
  });
}

/** The vendor picked one. The session ends with a request for the id alone, and the id alone is kept. */
async function pick(input: Record<string, unknown>, deps: PlacesDeps): Promise<PlacesAnswer> {
  const place = text(input.place, 300);
  const session = text(input.session, 36);
  if (!PLACE.test(place) || !SESSION.test(session)) return no('bad_input', 400);
  const stop = await reserve(deps, 'id_only');
  if (stop) return no(stop);
  const { status, data } = await google(deps, `places/${place}?sessionToken=${session}`, 'id');
  if (status !== 200 || !PLACE.test(String(data.id))) return no(status === 404 ? 'not_found' : 'failed');
  const { error } = await deps.service('places_vendor_pick', { p_user: deps.userId, p_place: data.id });
  return error ? no('failed') : yes({});
}

/** Staff: does the phone on the listing match the vendor's? The number itself never leaves this function. */
async function check(input: Record<string, unknown>, deps: PlacesDeps): Promise<PlacesAnswer> {
  const { data: found, error } = await deps.service('places_check_input', { p_vendor: input.vendor, p_staff: deps.userId });
  if (error) return no('failed');
  const { place_id: place, phone } = (found ?? {}) as { place_id?: string | null; phone?: string | null };
  if (!place || !PLACE.test(place)) return no('no_listing');
  const stop = await reserve(deps, 'check');
  if (stop) return no(stop);
  const { status, data } = await google(deps, `places/${place}`, 'nationalPhoneNumber,attributions');
  if (status === 404) return yes({ result: 'not_found', providers: [] });
  if (status !== 200) return no('failed');
  const theirs = digits(data.nationalPhoneNumber);
  return yes({ result: !theirs || !digits(phone) ? 'not_found' : theirs === digits(phone) ? 'matches' : 'does_not_match', place, providers: providers(data.attributions) });
}

/** Staff: names and addresses only. */
async function search(input: Record<string, unknown>, deps: PlacesDeps): Promise<PlacesAnswer> {
  const words = text(input.text, 120);
  if (words.length < 3) return no('bad_input', 400);
  const stop = await reserve(deps, 'search');
  if (stop) return no(stop);
  const { status, data } = await google(deps, 'places:searchText', 'places.id,places.displayName,places.formattedAddress,places.attributions', { textQuery: words, regionCode: 'NG', pageSize: 20 });
  if (status !== 200) return no('failed');
  const list = (Array.isArray(data.places) ? data.places : []) as { id?: unknown; displayName?: { text?: unknown }; formattedAddress?: unknown; attributions?: unknown }[];
  return yes({ places: list.flatMap((p) => (PLACE.test(String(p.id)) ? [{ id: p.id, name: text(p.displayName?.text, 120), where: text(p.formattedAddress, 200), providers: providers(p.attributions) }] : [])) });
}

/** Staff asked for the phone of one place. Counted and capped apart. */
async function contact(input: Record<string, unknown>, deps: PlacesDeps): Promise<PlacesAnswer> {
  const place = text(input.place, 300);
  if (!PLACE.test(place)) return no('bad_input', 400);
  const stop = await reserve(deps, 'contact');
  if (stop) return no(stop);
  const { status, data } = await google(deps, `places/${place}`, 'nationalPhoneNumber');
  return status === 200 ? yes({ phone: text(data.nationalPhoneNumber, 40) || null }) : no(status === 404 ? 'not_found' : 'failed');
}

const ACTIONS: Record<string, { kind: 'autocomplete' | 'check' | 'search' | 'contact'; run: typeof suggest }> = {
  suggest: { kind: 'autocomplete', run: suggest },
  pick: { kind: 'autocomplete', run: pick },
  check: { kind: 'check', run: check },
  search: { kind: 'search', run: search },
  contact: { kind: 'contact', run: contact },
};

export async function handlePlaces(raw: unknown, deps: PlacesDeps): Promise<PlacesAnswer> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const action = Object.hasOwn(ACTIONS, String(input.action)) ? ACTIONS[String(input.action)] : undefined;
  if (!action) return no('bad_input', 400);
  const may = await deps.asCaller('places_may', { p_kind: action.kind });
  if (may.error || may.data !== true) return no('not_allowed', 403);
  if (!deps.key) return no('no_key');
  try {
    return await action.run(input, deps);
  } catch {
    return no('failed');
  }
}
