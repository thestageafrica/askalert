'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button } from '@askalert/ui';
import { STEP_NAMES, clubError, detailsSchema, imageSchema } from '../lib/club';
import { formatNairaFromKobo } from '../lib/format-naira';
import { clubAdminCall } from './club-admin-shared';
import { AdminClubPicture } from './club-images';
import { ErrorState, LoadingRows, Panel, StatusBadge } from './admin-ui';

const previewSchema = z.object({
  name: z.string(), description: z.string(), category: z.string(), unit_label: z.string(), stage: z.string().optional(), images: z.array(imageSchema), details: detailsSchema,
  variants: z.array(z.object({ id: z.string(), size: z.string(), colour: z.string() })),
  price: z.object({ unit_minor: z.number(), shipping_minor: z.number(), duties_minor: z.number(), handling_minor: z.number(), vat_minor: z.number(), total_minor: z.number(), dollar_rate_minor: z.number() }).nullish(),
  saving: z.object({ saving_minor: z.number(), compared_with: z.string(), checked_on: z.string() }).nullish(),
  progress: z.object({ units: z.number(), target: z.number(), percent: z.number() }).nullish(),
  deadline: z.object({ at: z.string(), for: z.string() }).nullish(),
  timeline: z.array(z.object({ step: z.string(), state: z.string(), at: z.string().nullable(), expected: z.string().nullable() })).nullish(),
});
type Preview = z.infer<typeof previewSchema>;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });

/** The same data a member's page gets, published or not. */
export function ClubPreview({ id, onClose }: { id: string; onClose: () => void }) {
  const [state, setState] = useState<{ data: Preview | null; error: string | null } | null>(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    void clubAdminCall('admin_club_preview', { p_id: id }).then((res) => {
      const parsed = previewSchema.safeParse(res.data);
      setState(parsed.success ? { data: parsed.data, error: null } : { data: null, error: clubError(res.error ?? '') });
    });
  }, [id]);
  const p = state?.data;
  const lines: [string, number][] = p?.price ? [['Goods and AskAlert’s service', p.price.unit_minor], ['Share of shipping', p.price.shipping_minor], ['Duties', p.price.duties_minor], ['Handling at the hub', p.price.handling_minor], ['VAT on AskAlert’s fee only', p.price.vat_minor], ['Total', p.price.total_minor]] : [];
  return (
    <Panel title="Preview as a member" description="What the member’s page shows. Buttons are left out." actions={<Button type="button" variant="secondary" onClick={onClose}>Close preview</Button>}>
      {!state ? <LoadingRows rows={3} /> : null}
      {state?.error ? <ErrorState message={state.error} /> : null}
      {p ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-2">
            <AdminClubPicture image={p.images[shown]} full className="aspect-square w-full rounded-2xl" />
            <div className="flex gap-2 overflow-x-auto">{p.images.map((image, i) => <button key={image.id} type="button" className="size-16 shrink-0 overflow-hidden rounded-xl" onClick={() => setShown(i)} aria-label={`Show picture ${i + 1}`}><AdminClubPicture image={image} className="size-full" /></button>)}</div>
            {p.images.length === 0 ? <p className="text-sm font-semibold">Members see no picture yet: none has passed the scan.</p> : null}
          </div>
          <div className="space-y-4 text-sm">
            <div><p className="text-xs text-muted-foreground">{p.category}</p><h3 className="text-xl font-extrabold">{p.name}</h3>{p.stage ? <StatusBadge tone="accent">{p.stage.replaceAll('_', ' ')}</StatusBadge> : null}</div>
            <p>{p.description}</p>
            {p.saving ? <p className="font-semibold">{formatNairaFromKobo(p.saving.saving_minor)} less than {p.saving.compared_with}, checked on {day(p.saving.checked_on)}</p> : null}
            {p.progress ? <p>{p.progress.units} of {p.progress.target} {p.unit_label}s ({p.progress.percent}%)</p> : null}
            {p.deadline ? <p>{p.deadline.for === 'payment' ? 'Payment' : 'Interest'} closes {day(p.deadline.at)}</p> : null}
            {p.variants.length ? <p>Options: {p.variants.map((v) => [v.size, v.colour].filter(Boolean).join(', ')).join(' · ')}</p> : null}
            {lines.length ? <dl className="divide-y divide-border">{lines.filter(([, n]) => n > 0).map(([label, n]) => <div key={label} className="flex justify-between gap-3 py-1.5 last:font-extrabold"><dt>{label}</dt><dd className="tabular-nums">{formatNairaFromKobo(n)}</dd></div>)}</dl> : null}
            {p.timeline ? <ol className="space-y-1">{p.timeline.map((s) => <li key={s.step}>{s.state === 'done' ? '✓' : '○'} {STEP_NAMES[s.step] ?? s.step}{s.at ? `, ${day(s.at)}` : s.expected ? `, expected ${day(s.expected)}` : ''}</li>)}</ol> : null}
            {([['About', p.details.about], ['Comes from', p.details.supplier_country], ['Pickup', [p.details.hub_address, p.details.pickup_hours].filter(Boolean).join('\n')], ['If it does not fill', p.details.if_not_filled], ['If goods arrive damaged', p.details.if_damaged],
              ['Specifications', p.details.specs.map((s) => `${s.label}: ${s.value}`).join('\n')], ['Checks done', p.details.checks.join('\n')], ['Questions', p.details.faq.map((f) => `${f.q}\n${f.a}`).join('\n\n')]] as const).filter(([, body]) => body).map(([title, body]) => <div key={title}><h4 className="font-bold">{title}</h4><p className="whitespace-pre-line text-muted-foreground">{body}</p></div>)}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
