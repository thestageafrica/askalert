'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Skeleton } from '@askalert/ui';
import { ClubControls, ClubHeader, Faq, JoinCard, card } from './club-shared';
import { ClubOrders } from './club-orders';
import { PillTabs, Row, RowCard, StatusChip, SwitchButton, useTabParam } from './settings-parts';
import { ClubPicture } from '../club/club-picture';
import { Problem } from '../club/parts';
import { ProductRequests } from '../club/requests';
import { ShipmentRow } from '../club/shipment-row';
import { activeOrders, clubCall, clubLoad, clubSchema, itemHref, openSchema, ordersSchema, type Club, type ClubOpen, type ClubOrder } from '../../lib/app/club';

const TABS = ['shipments', 'orders', 'ask', 'help'] as const;

function Alerts({ on, onChange }: { on: boolean; onChange: () => void }) {
  const [value, setValue] = useState(on);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(on), [on]);
  const change = async (next: boolean) => {
    setValue(next);
    setBusy(true);
    const res = await clubCall('club_watch', { p_on: next });
    setBusy(false);
    setError(res.error);
    if (res.error) setValue(!next);
    else onChange();
  };
  return (
    <div>
      <RowCard label="Alerts"><Row icon="bell" label="New shipment alerts" note="We tell you when a shipment opens"><SwitchButton checked={value} label="New shipment alerts" disabled={busy} onChange={(next) => void change(next)} /></Row></RowCard>
      {error ? <p role="alert" className="mt-1 text-sm font-semibold text-danger">{error}</p> : null}
    </div>
  );
}

export function Business({ saved, onChange }: { saved: ClubOpen['business']; onChange: () => void }) {
  const [name, setName] = useState(saved?.business_name ?? '');
  const [cac, setCac] = useState(saved?.cac_number ?? '');
  const [notice, setNotice] = useState<string | null>(null);
  const same = saved !== null && name.trim() === saved.business_name && cac.trim() === (saved.cac_number ?? '');
  return (
    <form className={card} onSubmit={(event) => {
      event.preventDefault();
      void clubCall('club_save_business', { p_name: name, p_cac: cac }).then((res) => { setNotice(res.error ?? 'Saved. We will check it.'); if (!res.error) onChange(); });
    }}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-extrabold text-foreground">Buying as a business?</h2>
        {saved ? <StatusChip tone={saved.verified ? 'good' : 'neutral'}>{saved.verified ? 'Checked' : 'Waiting to be checked'}</StatusChip> : null}
      </div>
      <p className="text-sm text-muted-foreground">A checked business may order more units.</p>
      <Input label="Business name" value={name} maxLength={120} autoComplete="organization" onChange={(event) => setName(event.target.value)} />
      <Input label="CAC number" value={cac} maxLength={20} onChange={(event) => setCac(event.target.value)} />
      {saved ? <p className="text-xs text-muted-foreground">{saved.verified ? 'If you change this, we check your business again. Until then you can order only the usual number of units.' : 'If you change this, we check the new details.'}</p> : null}
      <Button type="submit" variant="secondary" className="min-h-11 w-full" disabled={name.trim().length < 2 || same}>Save business details</Button>
      {notice ? <p role="status" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </form>
  );
}

/** What joining gives, as the server really does it: the first hours go to people who asked for units and to members who have collected an order before. */
export function MemberLine({ club }: { club: Club }) {
  return <>Anyone can order. When payment opens, the first hours are for people who asked for units and for members who have collected an order before.{club.by_code ? ' Members get club news on WhatsApp.' : ''}</>;
}

export function Shipments({ open, onChange, onAsk }: { open: ClubOpen; onChange: () => void; onAsk: () => void }) {
  return (
    <div className="space-y-4">
      <Alerts on={open.watching} onChange={onChange} />
      {open.batches.length ? (
        <ul aria-label="Open shipments" className="grid grid-cols-1 gap-3 lg:grid-cols-2">{open.batches.map((b) => <li key={b.id}><ShipmentRow batch={b} /></li>)}</ul>
      ) : (
        <div className={card}>
          <p className="font-bold text-foreground">No shipment is open right now.</p>
          <p className="text-sm text-muted-foreground">Ask for a product, or let us tell you when one opens.</p>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onAsk}>Ask for a product</Button>
        </div>
      )}
      {open.wishes.length ? (
        <details className={`group ${card}`}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-bold text-foreground [&::-webkit-details-marker]:hidden">Saved, not open now ({open.wishes.length})<span aria-hidden className="text-lg leading-none text-muted-foreground transition group-open:rotate-90">›</span></summary>
          <ul className="flex gap-3 overflow-x-auto pb-1">
            {open.wishes.map((w) => <li key={w.product_id} className="w-32 shrink-0"><Link href={itemHref(w.product_id)} className="block space-y-2 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"><ClubPicture image={w.cover} alt="" className="aspect-square w-full rounded-2xl" /><span className="block truncate text-sm font-bold text-foreground">{w.name}</span></Link></li>)}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

const QUESTIONS: [string, string][] = [
  ['How it works', 'You show interest. When enough members have, payment opens for a short window. When the shipment is full it is locked and ordered.'],
  ['When do I pay?', 'Only when payment opens, and only if you choose to.'],
  ['What if the shipment does not fill?', 'AskAlert extends the window, takes the rest, makes the shipment smaller, or cancels it and returns the price of your order. The rule for the payment processing fee is shown before you pay.'],
  ['When will it arrive?', 'Each shipment shows an estimate. Dates can move.'],
  ['Something is damaged or missing', 'Report it from your order within 48 hours of pickup.'],
];

export function ClubImportView() {
  const [tab, setTab] = useTabParam(TABS);
  const [state, setState] = useState<{ club: Club | null; open: ClubOpen | null; error: string | null } | null>(null);
  const [orders, setOrders] = useState<{ data: ClubOrder[] | null; error: string | null } | null>(null);
  const loadOrders = useCallback(async () => setOrders(await clubLoad(ordersSchema, 'club_my_orders')), []);
  const load = useCallback(async () => {
    const [club, open] = await Promise.all([clubLoad(clubSchema, 'my_club', { p_side: 'import' }), clubLoad(openSchema, 'club_list_open')]);
    setState({ club: club.data, open: open.data, error: club.error ?? open.error });
  }, []);
  useEffect(() => {
    void load();
    void loadOrders();
  }, [load, loadOrders]);
  const { club, open, error } = state ?? {};

  return (
    <div className="mx-auto max-w-3xl pb-8">
      <ClubHeader side="import" club={club} title="Ivy Club" line="Group shipments at one price for every member." />
      <div className="space-y-4 pt-4">
        {!state ? <div className="space-y-3" aria-busy="true">{[0, 1, 2].map((n) => <Skeleton key={n} className="h-32 w-full rounded-[1.25rem]" />)}</div> : null}
        {error ? <Problem text={error} onRetry={() => { setState(null); void load(); }} /> : null}
        {club && !club.joined ? <JoinCard club={club} onChange={() => void load()}><MemberLine club={club} /></JoinCard> : null}
        {club && open ? (
          <div>
            <PillTabs label="Ivy Club" name="club" value={tab} onChange={setTab} tabs={[
              { id: 'shipments', label: 'Shipments', count: open.batches.length },
              { id: 'orders', label: 'My orders', count: activeOrders(orders?.data ?? []) },
              { id: 'ask', label: 'Ask for a product' },
              { id: 'help', label: 'Help' },
            ]} />
            <div role="tabpanel" id="club-panel" aria-labelledby={`club-tab-${tab}`} className="space-y-4">
              {tab === 'shipments' ? <Shipments open={open} onChange={() => void load()} onAsk={() => setTab('ask')} /> : null}
              {tab === 'orders' ? (
                !orders ? <Skeleton className="h-32 w-full rounded-[1.25rem]" /> : orders.error ? <Problem text="Your orders could not load." onRetry={() => void loadOrders()} />
                  : orders.data?.length ? <ClubOrders orders={orders.data} hub={club.hub} onChange={() => void loadOrders()} />
                    : <div className={card}><p className="font-bold text-foreground">No orders yet.</p><p className="text-sm text-muted-foreground">Your order shows here when payment opens and you choose to buy.</p></div>
              ) : null}
              {tab === 'ask' ? <><ProductRequests /><Business saved={open.business} onChange={() => void load()} /></> : null}
              {tab === 'help' ? <><Faq items={QUESTIONS} /><ClubControls club={club} onChange={() => void load()} /></> : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
