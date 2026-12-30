'use client';

import { RecordCode, RecordPeople } from '../record-code';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@askalert/ui';
import {
  NOT_LIVE_TEXT,
  candidateStatusLabel,
  getRequestDetail,
  inspectionStateLabel,
  leadStatusLabel,
  lifecycleLabel,
  maskedBuyer,
  requestSourceLabel,
  requestStatusLabel,
  timelineLabel,
  type RequestDetail,
} from '@askalert/db';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { formatWhen, labelForSlug, requestAdminClient, waitingText } from '../../lib/request-admin';
import { toneForStatus } from '../../lib/status-tone';
import { DetailLayout, EmptyState, ErrorState, KeyFacts, LoadingRows, PageHeader, Panel, StatusBadge, Timeline } from '../admin-ui';
import { PaymentsList } from '../payments/payment-links';
import { MatchPanel } from './match-panel';
import { RequestActions } from './request-actions';
import { RequestBuyerCard } from './request-buyer-card';
import { RequestChatPanel } from './request-chat-panel';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel title={title}>
      <div className="space-y-3">{children}</div>
    </Panel>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}

function Row({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 rounded-xl border border-border/60 bg-card-muted/40 px-3.5 py-3 text-sm">
      <div className="min-w-0 break-words">{left}</div>
      {right ? <div className="text-right text-xs text-muted-foreground">{right}</div> : null}
    </li>
  );
}

/** Everything about one request, from the database, with contact details hidden. */
export function RequestDetailPage({ requestId }: { requestId: string }) {
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);

  const load = useCallback(async () => {
    const client = requestAdminClient();
    if (!client) {
      setConfigured(false);
      return;
    }
    setError(null);
    const result = await getRequestDetail(client, requestId);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDetail(result.value);
  }, [requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!configured) {
    return <EmptyState title="Not connected" description="This build is not connected to Supabase, so there is no real request to show." />;
  }
  if (error) {
    return (
      <div className="space-y-4">
        <ErrorState message={error} onRetry={() => void load()} />
        <Button href="/requests/" variant="secondary">
          Back to the queue
        </Button>
      </div>
    );
  }
  if (!detail) {
    return <LoadingRows rows={4} label="Loading request" />;
  }

  const items = Array.isArray(detail.need.items) ? detail.need.items : [];
  const summary = typeof detail.need.summary === 'string' ? detail.need.summary : null;
  const waiting = detail.is_waiting ? waitingText(hoursSince(detail.waiting_since)) : null;

  const header = (
    <PageHeader
      hero
      back={{ href: '/requests/', label: 'Back to the queue' }}
      eyebrow="Request"
      title={detail.reference}
      description={
        <>
          {labelForSlug(detail.category_slug)}
          {detail.type_slug ? ` · ${labelForSlug(detail.type_slug)}` : ''} · {labelForSlug(detail.area_slug)}
        </>
      }
      badges={
        <>
          <StatusBadge tone={toneForStatus(detail.status)}>
            {detail.lifecycle && detail.status !== 'waiting_for_account' ? lifecycleLabel(detail.lifecycle) : requestStatusLabel(detail.status)}
          </StatusBadge>
          {waiting ? <StatusBadge tone="warning">{waiting}</StatusBadge> : null}
          {detail.duplicate_of ? <StatusBadge tone="warning">Possible duplicate of {detail.duplicate_of}</StatusBadge> : null}
          <StatusBadge tone="info" className="!bg-surface/15 !text-surface">
            {inspectionStateLabel(detail.inspection_state)}
          </StatusBadge>
        </>
      }
    >
      <KeyFacts
        onDark
        columns={4}
        items={[
          { label: 'Source', value: requestSourceLabel(detail.source) },
          { label: 'Buyer', value: maskedBuyer(detail.buyer_last4) },
          { label: 'Sent', value: formatWhen(detail.created_at) },
          { label: 'Quotes', value: String(detail.quote_list.length) },
        ]}
      />
    </PageHeader>
  );

  return (
    <DetailLayout
      header={header}
      aside={<RequestActions detail={detail} onDone={() => void load()} />}
      main={
        <>

      <RequestBuyerCard requestId={detail.id} />
      <MatchPanel requestId={detail.id} category={detail.category_slug} onDone={() => void load()} />
      <RequestChatPanel requestId={detail.id} />

      <Section title="What the buyer asked for">
        {summary ? <p className="text-sm">{summary}</p> : null}
        {detail.service_slugs.length > 0 ? (
          <p className="text-sm text-muted-foreground">
            Services: {detail.service_slugs.map(labelForSlug).join(', ')}
          </p>
        ) : null}
        {detail.budget_min_minor !== null || detail.budget_max_minor !== null ? (
          <p className="text-sm text-muted-foreground">
            Budget:{' '}
            {detail.budget_min_minor !== null ? formatNairaFromKobo(detail.budget_min_minor) : 'No minimum'} to{' '}
            {detail.budget_max_minor !== null ? formatNairaFromKobo(detail.budget_max_minor) : 'no maximum'}
          </p>
        ) : null}
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">
            All details ({items.length} {items.length === 1 ? 'item' : 'items'})
          </summary>
          <pre className="mt-2 max-h-80 overflow-auto rounded-xl bg-card-muted p-3 text-xs">
            {JSON.stringify(detail.need, null, 2)}
          </pre>
        </details>
        <p className="text-xs text-muted-foreground">
          Phone numbers and emails are hidden on this screen.
        </p>
        <p className="text-xs text-muted-foreground">
          Catalog version:{' '}
          {detail.catalog_version
            ? `version ${detail.catalog_version.version_number}`
            : detail.catalog_version_in_request
              ? `version ${detail.catalog_version_in_request} (from the request)`
              : 'not recorded'}
        </p>
      </Section>

      <Section title="Search and matching">
        {detail.mission ? (
          <p className="text-sm text-muted-foreground">
            Search step: {requestStatusLabel(detail.mission.status.toLowerCase())} · reaches up to{' '}
            {detail.mission.top_n} vendors · {detail.mission.matched_count} matched · plan allows{' '}
            {detail.vendor_cap}
          </p>
        ) : (
          <Empty text="No search has started for this request." />
        )}
        {!detail.leads_live ? <Empty text={`${NOT_LIVE_TEXT} Vendors are not being asked by WhatsApp yet.`} /> : null}
        {detail.candidates.length === 0 ? (
          <Empty text="No vendors were picked." />
        ) : (
          <ul className="space-y-2">
            {detail.candidates.map((candidate) => (
              <Row
                key={candidate.vendor_profile_id}
                left={
                  <>
                    <p className="font-semibold">{candidate.vendor_name} <RecordCode id={candidate.vendor_profile_id} /> <RecordPeople id={candidate.vendor_profile_id} /></p>
                    <p className="text-xs text-muted-foreground">
                      {candidateStatusLabel(candidate.status)}
                      {candidate.match_score !== null ? ` · match score ${candidate.match_score.toFixed(2)}` : ''}
                    </p>
                  </>
                }
                right={
                  <>
                    <p>Asked {formatWhen(candidate.contacted_at)}</p>
                    {candidate.nudged_at ? <p>Nudged {formatWhen(candidate.nudged_at)}</p> : null}
                    {candidate.responded_at ? <p>Answered {formatWhen(candidate.responded_at)}</p> : null}
                  </>
                }
              />
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          This log shows the vendors that were picked. Vendors that did not match are not recorded.
        </p>
        {detail.outreach?.deliveryByChannel &&
        Object.keys(detail.outreach.deliveryByChannel).length > 0 ? (
          <div className="mt-3 space-y-2">
            <p className="text-sm font-semibold">Delivery by channel</p>
            <ul className="space-y-1">
              {Object.entries(detail.outreach.deliveryByChannel).map(([channel, raw]) => {
                const row = raw as {
                  latestStatus?: string;
                  sent?: number;
                  delivered?: number;
                  failed?: number;
                  skipped?: number;
                };
                return (
                  <li key={channel} className="text-xs text-muted-foreground">
                    {channel.replaceAll('_', ' ')} · {row.latestStatus ?? 'unknown'}
                    {typeof row.sent === 'number' ? ` · sent ${row.sent}` : ''}
                    {typeof row.delivered === 'number' && row.delivered > 0
                      ? ` · delivered ${row.delivered}`
                      : ''}
                    {typeof row.failed === 'number' && row.failed > 0 ? ` · failed ${row.failed}` : ''}
                    {typeof row.skipped === 'number' && row.skipped > 0
                      ? ` · skipped ${row.skipped}`
                      : ''}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {detail.outreach?.deliveryAttempts && detail.outreach.deliveryAttempts.length > 0 ? (
          <div className="mt-3 space-y-2">
            <p className="text-sm font-semibold">Delivery attempts</p>
            <ul className="space-y-1">
              {detail.outreach.deliveryAttempts.map((attempt, index) => {
                const row = attempt as {
                  channel?: string;
                  status?: string;
                  reason?: string;
                  created_at?: string;
                };
                return (
                  <li key={`${row.channel ?? 'ch'}-${index}`} className="text-xs text-muted-foreground">
                    {(row.channel ?? 'channel').replaceAll('_', ' ')} · {row.status ?? 'unknown'}
                    {row.reason ? ` · ${row.reason}` : ''}
                    {row.created_at ? ` · ${formatWhen(row.created_at)}` : ''}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {detail.outreach?.quotes && detail.outreach.quotes.length > 0 ? (
          <div className="mt-3 space-y-2">
            <p className="text-sm font-semibold">Quotes on this outreach</p>
            <ul className="space-y-1">
              {detail.outreach.quotes.map((quote, index) => {
                const row = quote as {
                  id?: string;
                  vendor_name?: string;
                  amount_minor?: number;
                  kind?: string;
                  status?: string;
                };
                return (
                  <li key={row.id ?? `q-${index}`} className="text-xs text-muted-foreground">
                    {row.vendor_name ?? 'Vendor'}
                    {typeof row.amount_minor === 'number'
                      ? ` · ${formatNairaFromKobo(row.amount_minor)}`
                      : ''}
                    {row.kind ? ` · ${row.kind}` : ''}
                    {row.status ? ` · ${row.status}` : ''}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </Section>

      <Section title="Leads sent to vendors">
        {detail.leads.length === 0 ? (
          <Empty text="No leads yet." />
        ) : (
          <ul className="space-y-2">
            {detail.leads.map((lead) => (
              <Row
                key={lead.lead_ref}
                left={
                  <>
                    <p className="font-semibold">{lead.vendor_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {lead.lead_ref} · {leadStatusLabel(lead.status)}
                      {lead.quoted_amount_minor !== null
                        ? ` · ${formatNairaFromKobo(lead.quoted_amount_minor)}`
                        : ''}
                    </p>
                  </>
                }
                right={<p>Sent {formatWhen(lead.sent_at)}</p>}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Quotes">
        {detail.quote_list.length === 0 ? (
          <Empty text="No quotes yet." />
        ) : (
          <ul className="space-y-2">
            {detail.quote_list.map((quote) => (
              <Row
                key={quote.id}
                left={
                  <>
                    <p className="font-semibold">
                      {quote.vendor_name} · {formatNairaFromKobo(quote.amount_minor)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {labelForSlug(quote.status)}
                      {quote.rank_reason ? ` · ${quote.rank_reason}` : ''}
                    </p>
                  </>
                }
                right={<p>{formatWhen(quote.created_at)}</p>}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Site visits">
        {detail.inspections.length === 0 ? (
          <Empty text="No site visits for this request." />
        ) : (
          <ul className="space-y-2">
            {detail.inspections.map((visit) => (
              <Row
                key={visit.id}
                left={
                  <>
                    <p className="font-semibold">
                      {labelForSlug(visit.service_slug)} · {visit.vendor_name ?? 'No vendor yet'} <RecordCode id={visit.id} />
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {inspectionStateLabel(visit.state)} · Visit fee {formatNairaFromKobo(visit.fee_minor)}{' '}
                      {visit.fee_paid ? '(paid)' : '(not paid)'}
                      {visit.quote_total_minor !== null
                        ? ` · Job quote ${formatNairaFromKobo(visit.quote_total_minor)} ${
                            visit.job_paid ? '(paid)' : '(not paid)'
                          }`
                        : ''}
                    </p>
                  </>
                }
                right={<p>{formatWhen(visit.created_at)}</p>}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Bookings and payments">
        {detail.bookings.length === 0 ? (
          <Empty text="No bookings yet." />
        ) : (
          <ul className="space-y-2">
            {detail.bookings.map((booking) => (
              <Row
                key={booking.id}
                left={
                  <>
                    <p className="font-semibold">
                      {booking.vendor_name} · {formatNairaFromKobo(booking.total_minor)} <RecordCode id={booking.id} /> <RecordPeople id={booking.id} only="vendor" />
                    </p>
                    <p className="text-xs text-muted-foreground">{labelForSlug(booking.status)}</p>
                  </>
                }
                right={<p>{formatWhen(booking.created_at)}</p>}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Warranty claims">
        {detail.claims.length === 0 ? (
          <Empty text="No claims on this request." />
        ) : (
          <ul className="space-y-2">
            {detail.claims.map((claim) => (
              <Row
                key={claim.booking_id}
                left={
                  <>
                    <p className="font-semibold">{inspectionStateLabel(claim.state)}</p>
                    {claim.remedy ? <p className="text-xs text-muted-foreground">{claim.remedy}</p> : null}
                  </>
                }
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="What the team did">
        {detail.actions.length === 0 ? (
          <Empty text="Nobody on the team has acted on this request." />
        ) : (
          <ul className="space-y-2">
            {detail.actions.map((action) => (
              <Row
                key={`${action.kind}-${action.at}`}
                left={
                  <>
                    <p className="font-semibold">{timelineLabel(`admin_${action.kind}`)}</p>
                    <p className="text-xs text-muted-foreground">
                      {action.by}
                      {action.result === 'not_live' ? ` · ${NOT_LIVE_TEXT} Saved as a note only.` : ''}
                      {action.reason ? ` · ${action.reason}` : ''}
                    </p>
                  </>
                }
                right={<p>{formatWhen(action.at)}</p>}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Buyer update deliveries">
        {!detail.buyerDeliveries || detail.buyerDeliveries.length === 0 ? (
          <Empty text="No buyer updates logged yet." />
        ) : (
          <ul className="space-y-2">
            {detail.buyerDeliveries.map((row) => (
              <Row
                key={row.id}
                left={
                  <>
                    <p className="font-semibold">
                      {row.title || row.milestone.replaceAll('_', ' ')} · {row.channel}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {row.status}
                      {row.reason ? ` · ${row.reason}` : ''}
                      {row.body ? ` · ${row.body}` : ''}
                    </p>
                  </>
                }
                right={<p>{formatWhen(row.created_at)}</p>}
              />
            ))}
          </ul>
        )}
      </Section>

      <PaymentsList kind="request" id={requestId} />

      <Section title="Timeline">
        <Timeline
          empty="No events yet."
          items={detail.timeline.map((entry, index) => ({
            key: `${entry.at}-${entry.kind}-${index}`,
            title: timelineLabel(entry.kind),
            meta: formatWhen(entry.at),
            detail: entry.detail ?? undefined,
          }))}
        />
      </Section>

        </>
      }
    />
  );
}

function hoursSince(value: string | null): number | null {
  if (!value) {
    return null;
  }
  const then = Date.parse(value);
  if (Number.isNaN(then)) {
    return null;
  }
  return Math.max(0, Math.floor((Date.now() - then) / 3_600_000));
}
