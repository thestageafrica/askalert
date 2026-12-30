'use client';

/** The questions of a new request, one component for each step. They hold no state: the flow does. */
import { quantityRules, type CatalogCategorySeed, type ResolvedCatalogTree } from '@askalert/catalog';
import { formatNairaInput, parseNairaInput } from '@askalert/payments/browser';
import { Input, cn } from '@askalert/ui';
import { modeAvailable, type AgentModes } from '../../lib/app/agent-modes';
import { lagosToday, wantsInspection, type BuyerRequestDraft, type InspectionNeed } from '../../lib/app/buyer-request';
import { involvementOptions } from '../../lib/app/involvement';
import type { DetailField } from '../../lib/app/request-plan';
import { QUICK_TIMES, quickDays } from '../../lib/app/request-steps';
import type { InvolvementMode } from '../../lib/app/types';
import { Choice, QuickPick } from './choice';
import { StepIntro } from './step-intro';

export function CategoryStep({
  seeds,
  selected,
  onSelect,
}: {
  seeds: readonly CatalogCategorySeed[];
  selected: string;
  onSelect: (slug: string) => void;
}) {
  return (
    <div>
      <StepIntro title="What do you need?" body="Start with a category." />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {seeds.map((seed) => (
          <button
            key={seed.category_slug}
            type="button"
            className={cn(
              'min-h-11 rounded-2xl border px-4 py-3 text-left text-sm font-bold',
              selected === seed.category_slug
                ? 'border-orange-500 bg-orange-500/10'
                : 'border-border bg-card-muted',
            )}
            onClick={() => onSelect(seed.category_slug)}
          >
            {seed.category_name}
          </button>
        ))}
      </div>
    </div>
  );
}

export function TypeStep({
  typeLabel,
  types,
  selected,
  onSelect,
}: {
  typeLabel: string;
  types: ResolvedCatalogTree['types'];
  selected: string;
  onSelect: (slug: string) => void;
}) {
  return (
    <div>
      <StepIntro
        title={`Which ${typeLabel.toLowerCase()}?`}
        body="Pick the closest one."
      />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {types
          .filter((type) => type.status === 'active')
          .map((type) => (
            <Choice key={type.slug} on={selected === type.slug} onPick={() => onSelect(type.slug)}>
              {type.name}
            </Choice>
          ))}
      </div>
    </div>
  );
}

export function ServicesStep({
  tree,
  typeSlug,
  selected,
  onToggle,
}: {
  tree: ResolvedCatalogTree;
  typeSlug: string;
  selected: string[];
  onToggle: (slug: string) => void;
}) {
  const type = tree.types.find((item) => item.slug === typeSlug);
  const services = type?.services.filter((service) => service.status === 'active') ?? [];

  return (
    <div>
      <StepIntro
        title="Which service do you need?"
        body="Pick one or more."
      />
      <div className="space-y-2">
        {services.map((service) => {
          const on = selected.includes(service.slug);
          return (
            <Choice key={service.slug} on={on} onPick={() => onToggle(service.slug)}
              note={countedIn(tree.categorySlug, service)}>
              {service.name}
            </Choice>
          );
        })}
      </div>
    </div>
  );
}

/** What is counted for this service, so nobody has to guess on the next step. */
function countedIn(categorySlug: string, service: ResolvedCatalogTree['types'][number]['services'][number]): string | undefined {
  const rules = quantityRules(categorySlug, service.slug);
  if (service.inspection_mode === 'required') return 'The vendor looks at it first';
  if (rules.mode === 'none' || !rules.plural) return undefined;
  return `Priced by the number of ${rules.plural}${service.min_value != null && service.min_value > 1 ? `, usually from ${service.min_value}` : ''}`;
}

export function DetailsStep({
  fields,
  draft,
  onQuantity,
  onAttribute,
}: {
  fields: readonly DetailField[];
  draft: BuyerRequestDraft;
  onQuantity: (serviceSlug: string, quantity: number) => void;
  onAttribute: (key: string, value: string | number | boolean) => void;
}) {
  const job = fields.find((f) => f.kind === 'job');
  const counted = fields.filter((f) => f.kind === 'quantity').length;
  return (
    <div className="space-y-5">
      <StepIntro
        title={job ? (job.need === 'viewing' ? 'What are you looking for?' : 'Tell us about the job') : counted === fields.length ? 'How many?' : 'A few details'}
        body={
          job?.need === 'viewing'
            ? 'Say what you want, and when you can view it.'
            : job
              ? 'Describe the problem. You can add photos on the next step.'
              : counted === fields.length
                ? 'A rough number is fine. You can change it with the vendor.'
                : 'Vendors use this to give you a fair price.'
        }
      />
      {fields.map((field) => {
        if (field.kind === 'job') return <JobField key="job" field={field} draft={draft} onAttribute={onAttribute} />;
        if (field.kind === 'quantity') {
          const quantity = draft.items.find((row) => row.serviceSlug === field.serviceSlug)?.quantity ?? 0;
          return (
            <div key={`n-${field.serviceSlug}`} className="rounded-2xl border border-border/60 bg-background/70 p-4">
              <Input
                label={field.label}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={quantity || ''}
                onChange={(event) => {
                  const raw = event.target.value;
                  onQuantity(field.serviceSlug, raw === '' ? 0 : Math.min(Number(raw), field.max ?? Number.MAX_SAFE_INTEGER));
                }}
                hint={field.hint ?? undefined}
              />
            </div>
          );
        }
        const label = field.required ? field.label : `${field.label} (optional)`;
        const value = draft.attributes[field.key];
        if (field.kind === 'choice') {
          return (
            <fieldset key={field.key} className="space-y-2">
              <legend className="mb-2 text-sm font-extrabold text-foreground">{label}</legend>
              {field.options.map((option) => (
                <Choice key={String(option.value)} on={value === option.value} onPick={() => onAttribute(field.key, option.value)}>{option.label}</Choice>
              ))}
            </fieldset>
          );
        }
        if (field.kind === 'words') {
          return (
            <div key={field.key}>
              <label htmlFor={field.key} className="block text-sm font-extrabold text-foreground">{label}</label>
              <textarea id={field.key} maxLength={500} value={String(value ?? '')} onChange={(event) => onAttribute(field.key, event.target.value)}
                className="mt-2 min-h-24 w-full rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
            </div>
          );
        }
        return (
          <Input
            key={field.key}
            label={label}
            type={field.kind === 'text' ? 'text' : field.kind}
            maxLength={field.kind === 'text' ? 240 : undefined}
            value={value === undefined ? '' : String(value)}
            onChange={(event) => onAttribute(field.key, event.target.value)}
            hint={field.kind === 'text' && field.required ? 'Not sure? Write “not sure”.' : undefined}
          />
        );
      })}
    </div>
  );
}

/** The job in the buyer's words and, where the service has one, the visit. */
function JobField({ field, draft, onAttribute }: { field: Extract<DetailField, { kind: 'job' }>; draft: BuyerRequestDraft; onAttribute: (key: string, value: string | boolean) => void }) {
  const { need } = field;
  const inspecting = wantsInspection(draft.attributes, need);
  return (
    <div className="space-y-3 rounded-2xl border border-border/60 bg-background/70 p-4">
      <label className="block text-sm font-extrabold text-foreground" htmlFor="problem">
        {need === 'viewing' ? 'Describe the place you want' : 'What is wrong, or what do you want done?'}
      </label>
      <textarea
        id="problem"
        className="min-h-24 w-full rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
        maxLength={500}
        value={String(draft.attributes.problem ?? '')}
        onChange={(event) => onAttribute('problem', event.target.value)}
      />
      {need !== 'viewing' ? (
        <div>
          <p className="text-xs text-muted-foreground">
            {need === 'required'
              ? 'This service usually needs an inspection before the vendor can give a job price. Untick if you do not want one; the vendor may still ask for it.'
              : 'Some jobs need an inspection before the vendor can give a job price. Tick if you would like one.'}
          </p>
          <label className="mt-1 flex min-h-11 items-center gap-3 text-sm font-bold text-foreground">
            <input
              type="checkbox"
              className="h-5 w-5 accent-orange-500"
              checked={inspecting}
              onChange={(event) => onAttribute('inspection_requested', event.target.checked)}
            />
            I would like an inspection first
          </label>
        </div>
      ) : null}
      {inspecting ? <VisitDay need={need} draft={draft} onAttribute={onAttribute} /> : null}
    </div>
  );
}

export function VisitDay({ need, draft, onAttribute }: { need: InspectionNeed; draft: BuyerRequestDraft; onAttribute: (key: string, value: string) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-extrabold text-foreground">Preferred date and time for {need === 'viewing' ? 'viewing' : 'inspection'}</legend>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input label="Date" type="date" min={lagosToday()} value={String(draft.attributes.inspection_date ?? '')} onChange={(event) => onAttribute('inspection_date', event.target.value)} />
        <Input label="Time" type="time" value={String(draft.attributes.inspection_time ?? '')} onChange={(event) => onAttribute('inspection_time', event.target.value)} />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">This is your preference. The vendor confirms the time before you pay any fee.</p>
    </fieldset>
  );
}

export function DateStep({
  draft,
  scheduled,
  dayWords,
  onChange,
}: {
  scheduled: boolean;
  /** What this service calls the day, for example "Check-in date". */
  dayWords: string | null;
  draft: BuyerRequestDraft;
  onChange: (patch: Partial<BuyerRequestDraft>) => void;
}) {
  return (
    <div className="space-y-4">
      <StepIntro title="When do you need this?" body={scheduled ? 'Pick the day and the time.' : 'Pick the day. Add an end date if it takes longer than one day.'} />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick days">
        {quickDays().map((day) => <QuickPick key={day.label} on={draft.startDate === day.date} onPick={() => onChange({ startDate: day.date })}>{day.label}</QuickPick>)}
      </div>
      <Input
        label={dayWords ?? 'Date'}
        type="date"
        min={lagosToday()}
        value={draft.startDate}
        onChange={(event) => onChange({ startDate: event.target.value })}
      />
      {scheduled ? null : (
        <Input
          label={dayWords === 'Check-in date' ? 'Check-out date (optional)' : 'End date (optional)'}
          type="date"
          min={draft.startDate || lagosToday()}
          value={draft.endDate}
          onChange={(event) => onChange({ endDate: event.target.value })}
        />
      )}
      {scheduled ? null : (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick times">
          {QUICK_TIMES.map((slot) => <QuickPick key={slot.label} on={draft.startTime === slot.time} onPick={() => onChange({ startTime: draft.startTime === slot.time ? '' : slot.time })}>{slot.label}</QuickPick>)}
        </div>
      )}
      <Input
        label={scheduled ? 'Pickup time' : 'Time (optional)'}
        type="time"
        value={draft.startTime}
        onChange={(event) => onChange({ startTime: event.target.value })}
      />
      {scheduled ? (
        <>
          <Input
            label="Pickup place"
            value={draft.venueText}
            maxLength={240}
            onChange={(event) => onChange({ venueText: event.target.value })}
            hint="For example the airport and terminal. Private until payment."
          />
          <Input
            label="Flight number (optional)"
            value={String(draft.items[0]?.attributes.flight_number ?? '')}
            maxLength={8}
            onChange={(event) =>
              onChange({
                items: draft.items.map((item) => ({
                  ...item,
                  attributes: { ...item.attributes, flight_number: event.target.value.toUpperCase() },
                })),
              })
            }
          />
        </>
      ) : null}
    </div>
  );
}

export function BudgetStep({
  draft,
  onChange,
}: {
  draft: BuyerRequestDraft;
  onChange: (patch: Partial<BuyerRequestDraft>) => void;
}) {
  return (
    <div className="space-y-4">
      <StepIntro
        title="Do you have a budget in mind?"
        body="You can leave this blank."
      />
      <p className="flex items-center gap-3 rounded-2xl border border-border bg-card-muted px-4 py-3 text-sm font-semibold text-foreground">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0 text-orange-text"><path d="M7 10V8a5 5 0 0 1 10 0v2M6 10h12v10H6z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
        Only you see this. Vendors are never shown your budget.
      </p>
      <Input
        label="Minimum (₦)"
        inputMode="decimal"
        value={
          draft.budgetMinMinor === null ? '' : formatNairaInput(draft.budgetMinMinor)
        }
        onChange={(event) => {
          const raw = event.target.value;
          onChange({
            budgetMinMinor: raw === '' ? null : (parseNairaInput(raw) ?? null),
          });
        }}
      />
      <Input
        label="Maximum (₦)"
        inputMode="decimal"
        value={
          draft.budgetMaxMinor === null ? '' : formatNairaInput(draft.budgetMaxMinor)
        }
        onChange={(event) => {
          const raw = event.target.value;
          onChange({
            budgetMaxMinor: raw === '' ? null : (parseNairaInput(raw) ?? null),
          });
        }}
      />
    </div>
  );
}

export function InvolvementStep({
  value,
  onChange,
  modes,
}: {
  value: InvolvementMode;
  onChange: (value: InvolvementMode) => void;
  modes: AgentModes;
}) {
  return (
    <div>
      <StepIntro
        title="How involved should AskAlert be?"
        body="Choose how much of the chase you want us to handle."
      />
      <div className="space-y-2">
        {involvementOptions
          .filter((option) => modeAvailable(option.id, modes))
          .map((option) => (
          <button
            key={option.id}
            type="button"
            className={cn(
              'w-full min-h-11 rounded-2xl border px-4 py-3 text-left',
              value === option.id
                ? 'border-orange-500 bg-orange-500/10'
                : 'border-border bg-card-muted',
            )}
            onClick={() => onChange(option.id)}
          >
            <p className="text-sm font-extrabold text-foreground">
              {option.title}{' '}
              <span className="font-semibold text-orange-text">({option.label})</span>
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{option.blurb}</p>
          </button>
        ))}
      </div>
    </div>
  );
}
