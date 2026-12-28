'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { formatNairaFromKobo } from '../lib/format-naira';
import { nairaToKobo, overviewSchema, type ClubOverview } from '../lib/club';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { ActionForm, Rows, clubAdminCall, type Run } from './club-admin-shared';
import { ClubImportPanels } from './club-import-panels';
import { Notice, PageHeader, Panel } from './admin-ui';

type Side = 'import' | 'export';

/** One Club area. Import is the buyer side, Export the vendor side; both tabs are laid out the same way. */
export function ClubAdminView() {
  const { role } = useAdminStore();
  const [side, setSide] = useState<Side>('import');
  const [overview, setOverview] = useState<ClubOverview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    setOverview(null);
    const res = await clubAdminCall('admin_club_overview', { p_side: side });
    const parsed = overviewSchema.safeParse(res.data);
    if (parsed.success) setOverview(parsed.data);
    else setNotice(res.error ?? 'Could not read the club.');
  }, [side]);
  useEffect(() => {
    void load();
  }, [load]);

  const run: Run = async (fn, args) => {
    const res = await clubAdminCall(fn, args);
    const refused = res.data && typeof res.data === 'object' && 'ok' in res.data && res.data.ok === false;
    setNotice(res.error ? `Not done: ${res.error}` : refused ? `Not done: ${JSON.stringify(res.data)}` : 'Saved.');
    await load();
    setVersion((v) => v + 1);
    return res.data;
  };
  const wanted = filter.trim().toLowerCase();

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Members" title="Ivy Club" description="Import is bought in buyer mode. Export is vendor mode. Turn the club on under Service switches." />
      <div role="tablist" className="flex gap-2">
        {(['import', 'export'] as const).map((s) => (
          <Button key={s} type="button" role="tab" aria-selected={side === s} variant={side === s ? 'primary' : 'secondary'} className="min-h-11" onClick={() => setSide(s)}>
            {s === 'import' ? 'Import' : 'Export'}
          </Button>
        ))}
      </div>
      {notice ? <Notice tone={notice === 'Saved.' ? 'success' : 'warning'}>{notice}</Notice> : null}
      <Input label="Filter" hint="Show rows containing this text." value={filter} onChange={(event) => setFilter(event.target.value)} />

      {overview ? (
        <Panel title="Members" description={`${overview.members} members. Joining costs ${overview.join_fee_minor === 0 ? 'nothing' : formatNairaFromKobo(overview.join_fee_minor)}. ${overview.testers} testers.`}>
          {can(role, 'admin_save_club_settings') ? (
            <div className="space-y-4">
              <ActionForm key={side} rpc="admin_save_club_settings" button="Save page text and fee"
                fields={[{ key: 'headline', label: 'Headline', initial: overview.headline }, { key: 'intro', label: 'Introduction', initial: overview.intro }, { key: 'fee', label: 'Joining fee in naira', initial: String(overview.join_fee_minor / 100) }, { key: 'reason', label: 'Reason' }]}
                send={(v) => {
                  const fee = nairaToKobo(v.fee ?? '');
                  return fee === null ? null : run('admin_save_club_settings', { p_side: side, p_headline: v.headline, p_intro: v.intro, p_join_fee_minor: fee, p_reason: v.reason });
                }} />
              <ActionForm rpc="admin_set_club_tester" button="Change a tester" fields={[{ key: 'user', label: 'User ID' }, { key: 'on', label: 'on or off', initial: 'on' }, { key: 'reason', label: 'Reason' }]}
                send={(v) => run('admin_set_club_tester', { p_user_id: v.user?.trim(), p_on: v.on?.trim() === 'on', p_reason: v.reason })} />
            </div>
          ) : null}
        </Panel>
      ) : null}

      {side === 'import' ? (
        <ClubImportPanels run={run} version={version} filter={wanted} />
      ) : (
        <Panel title="Export interest" description="Counts only. No names are shown.">
          <Rows empty="No interest yet." rows={(overview?.export_interest ?? [])
            .filter((r) => `${r.role} ${r.category} ${r.state}`.toLowerCase().includes(wanted))
            .map((r) => ({ key: `${r.role}:${r.category}:${r.state}`, text: `${r.people} ${r.role}: ${r.category}, ${r.state}` }))} />
        </Panel>
      )}
    </div>
  );
}
