'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Input } from '@askalert/ui';
import { REQUEST_STATUS, clubCall, clubDay, clubLoad, requestsSchema, type ClubRequest } from '../../lib/app/club';
import { addClubImages } from '../../lib/app/club-media';
import { useAppLimit } from '../../lib/app/app-limits';
import { money } from '../../lib/app/usage';
import { ThumbRow } from './carousel';
import { ClubPicture } from './club-picture';
import { Problem, panel } from './parts';
import { PhotoPicker } from './photo-picker';
import { area } from './reviews';

/** Whole naira typed by a person, in kobo. Empty is "no budget"; anything else that is not a number is undefined. */
export function budgetMinor(text: string): number | null | undefined {
  const plain = text.replace(/[,\s₦]/g, '');
  if (!plain) return null;
  return /^\d{1,7}$/.test(plain) && Number(plain) > 0 ? Number(plain) * 100 : undefined;
}

function Form({ onSent }: { onSent: () => void }) {
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [budget, setBudget] = useState('');
  const [link, setLink] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const limit = useAppLimit('club_request_images');
  const units = Number(quantity);
  const budgetKobo = budgetMinor(budget);
  const wrong = {
    name: name.trim().length < 3 ? 'Write at least 3 characters.' : undefined,
    quantity: Number.isInteger(units) && units >= 1 ? undefined : 'Use a whole number, 1 or more.',
    budget: budgetKobo === undefined ? 'Use whole naira, for example 25,000.' : undefined,
    link: link.trim() && !/^https:\/\/[^\s/]+\.[^\s]+$/i.test(link.trim()) ? 'Use a full web address that starts with https://.' : undefined,
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.values(wrong).some(Boolean)) return;
    setBusy(true);
    const res = await clubCall('club_request_product', { p_name: name, p_details: details, p_quantity: units, p_budget_minor: budgetKobo, p_link: link.trim() || null });
    const id = (res.data as { request_id?: string } | null)?.request_id;
    const pictures = id && photos.length ? await addClubImages('request', id, photos) : null;
    setBusy(false);
    setNotice(res.error ?? (pictures ? `Your request was sent. ${pictures}` : 'Your request was sent. We will tell you when a shipment is planned.'));
    if (res.error) return;
    setName(''); setDetails(''); setQuantity('1'); setBudget(''); setLink(''); setPhotos([]); setTried(false);
    onSent();
  };

  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)} noValidate>
      <Input label="Product" value={name} maxLength={120} error={tried ? wrong.name : undefined} onChange={(event) => setName(event.target.value)} />
      <label className="block space-y-1.5 text-sm font-medium text-foreground">Details (optional)
        <textarea className={area} value={details} maxLength={1000} placeholder="Size, colour, brand, what it is for" onChange={(event) => setDetails(event.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Quantity" type="number" inputMode="numeric" min={1} value={quantity} error={tried ? wrong.quantity : undefined} onChange={(event) => setQuantity(event.target.value)} />
        <Input label="Budget for one (optional)" inputMode="numeric" value={budget} hint="In naira. Only you see it." error={tried ? wrong.budget : undefined} onChange={(event) => setBudget(event.target.value)} />
      </div>
      <Input label="Link to a similar product (optional)" type="url" inputMode="url" value={link} maxLength={500} hint="Only AskAlert staff see the link." error={tried ? wrong.link : undefined} onChange={(event) => setLink(event.target.value)} />
      <PhotoPicker photos={photos} onChange={setPhotos} limit={limit} />
      <Button type="submit" className="w-full sm:w-auto" loading={busy} loadingText="Sending">Send request</Button>
      {notice ? <p role="status" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </form>
  );
}

export function RequestItem({ request }: { request: ClubRequest }) {
  return (
    <details className="group rounded-2xl border border-border/60">
      <summary className="flex min-h-16 cursor-pointer items-center gap-3 p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <ClubPicture image={request.images.find((i) => i.thumb)} alt="" className="size-12 shrink-0 rounded-xl" />
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-foreground">{request.name} × {request.quantity}</span><span className="block text-xs text-muted-foreground">{REQUEST_STATUS[request.status] ?? 'Received'} · {clubDay(request.created_at)}</span></span>
        <span aria-hidden className="text-muted-foreground transition group-open:rotate-90">›</span>
      </summary>
      <div className="space-y-3 border-t border-border/50 p-3 text-sm text-muted-foreground">
        {request.details ? <p className="whitespace-pre-line">{request.details}</p> : null}
        {request.budget_minor ? <p>Your budget for one: {money(request.budget_minor)}. Only you see this.</p> : null}
        {request.link_domain ? <p>Link: {request.link_domain}</p> : null}
        <ThumbRow images={request.images} name={request.name} />
      </div>
    </details>
  );
}

/** Ask for a product, and see what was asked before. */
export function ProductRequests() {
  const [state, setState] = useState<{ data: ClubRequest[] | null; error: string | null } | null>(null);
  const load = useCallback(async () => setState(await clubLoad(requestsSchema, 'club_my_requests')), []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section id="request" aria-labelledby="club-request" className="space-y-4">
      <div className="rounded-[1.25rem] border-2 border-dashed border-border p-4">
        <h2 id="club-request" className="text-base font-extrabold text-foreground">Looking for something else?</h2>
        <p className="mt-1 text-sm text-muted-foreground">Tell us the product. When enough members want it, we plan a shipment.</p>
      </div>
      <div className={panel}><Form onSent={() => void load()} /></div>
      {state?.error ? <Problem text={state.error} onRetry={() => void load()} /> : null}
      {state?.data?.length ? <div className="space-y-2"><h3 className="text-sm font-bold text-foreground">Your requests</h3>{state.data.map((r) => <RequestItem key={r.id} request={r} />)}</div> : null}
    </section>
  );
}
