import { listBuiltInCatalogSeeds, listCatalogSeeds } from './seeds';

/** How a service's quantity is asked and shown. */
export type QuantityRules = {
  mode: 'count' | 'none';
  singular: string | null;
  plural: string | null;
  suggestedMin: number | null;
  suggestedMax: number | null;
  min: number | null;
  max: number | null;
};

/**
 * The published service first, then the built-in seed (a catalog published before unit words existed has none), then
 * the category default in the same order.
 */
export function quantityRules(categorySlug: string | null | undefined, serviceSlug: string | null | undefined): QuantityRules {
  const categories = [listCatalogSeeds(), listBuiltInCatalogSeeds()].map((seeds) =>
    seeds.find((seed) => seed.category_slug === categorySlug),
  );
  const services = categories.map((category) => category?.services.find((service) => service.slug === serviceSlug));
  const own = services.find((service) => service?.quantity_mode ?? service?.unit_plural);
  const words = own ?? categories.find((category) => category?.quantity_mode ?? category?.unit_plural);
  const range = services.find((service) => service?.suggested_min != null || service?.suggested_max != null);
  const limits = services[0] ?? services[1];
  return {
    mode: words?.quantity_mode ?? 'count',
    singular: words?.unit_singular ?? words?.unit_plural ?? null,
    plural: words?.unit_plural ?? words?.unit_singular ?? null,
    suggestedMin: range?.suggested_min ?? null,
    suggestedMax: range?.suggested_max ?? null,
    min: limits?.quantity_min ?? null,
    max: limits?.quantity_max ?? null,
  };
}

/** "3 units of AC servicing". With no unit word "AC servicing × 3"; a service that is not counted is just its name. */
export function quantityPhrase(
  categorySlug: string | null | undefined,
  serviceSlug: string,
  quantity: number | null | undefined,
  name?: string,
): string {
  const label =
    name ??
    listCatalogSeeds().find((seed) => seed.category_slug === categorySlug)?.services.find((s) => s.slug === serviceSlug)?.name ??
    serviceSlug;
  const rules = quantityRules(categorySlug, serviceSlug);
  if (quantity == null || rules.mode === 'none') return label;
  const word = quantity === 1 ? rules.singular : rules.plural;
  return word ? `${quantity} ${word} of ${label}` : `${label} × ${quantity}`;
}

/** "Most people choose 1 to 10." Empty when there is no range worth saying. */
export function suggestedRangeText(rules: QuantityRules): string {
  const { suggestedMin, suggestedMax } = rules;
  return suggestedMin != null && suggestedMax != null && suggestedMin < suggestedMax
    ? `Most people choose ${suggestedMin} to ${suggestedMax}.`
    : '';
}

export function quantityQuestion(categorySlug: string | null | undefined, serviceSlug: string | undefined, name: string): string {
  const rules = quantityRules(categorySlug, serviceSlug);
  const question = rules.plural ? `How many ${rules.plural} for ${name}?` : `How many do you need for ${name}?`;
  return [question, suggestedRangeText(rules)].filter(Boolean).join(' ');
}
