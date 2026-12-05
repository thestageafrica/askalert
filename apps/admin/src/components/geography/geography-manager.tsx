'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { listStates, listLocationsForState, type GeoNode } from '@askalert/geo';
import { Button, CoveragePicker, Input, LocationSelect, cn } from '@askalert/ui';
import { useAdminStore } from '../../lib/admin-store';
import { useCatalogAdminStore } from '../../lib/catalog-admin-store';
import { useGeoAdminStore } from '../../lib/geo-admin-store';
import { canEditGeography, canPublishGeography } from '../../lib/roles';

type GeoOutcome = { ok: true } | { ok: false; error: string };

export function GeographyManager() {
  const { role } = useAdminStore();
  const store = useGeoAdminStore();
  const catalog = useCatalogAdminStore();
  const canEdit = canEditGeography(role);
  const canPublish = canPublishGeography(role);

  const nodes = store.draft.nodes;
  const states = useMemo(() => listStates(nodes), [nodes]);
  const [stateSlug, setStateSlug] = useState('lagos');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [activationCategory, setActivationCategory] = useState('');
  const [pickerValue, setPickerValue] = useState({ stateSlug: 'lagos', locationSlug: '' });
  const [coverageSlugs, setCoverageSlugs] = useState<string[]>([]);

  const locations = useMemo(
    () => listLocationsForState(stateSlug, nodes, { includeStatewide: true }),
    [nodes, stateSlug],
  );
  const selected =
    nodes.find((node) => node.id === selectedId) ?? locations.find((node) => !node.isStatewide) ?? null;

  const categoryOptions = catalog.drafts.filter((item) => item.status !== 'archived');
  const activeCategory = activationCategory || categoryOptions[0]?.category_slug || '';

  const run = async (action: () => Promise<GeoOutcome>, success: string) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result.ok) {
      setError(null);
      setMessage(success);
    } else {
      setMessage(null);
      setError(result.error);
    }
  };

  const local = (result: { ok: true } | { ok: false; error: string }, success: string) => {
    if (result.ok) {
      setError(null);
      setMessage(success);
    } else {
      setMessage(null);
      setError(result.error);
    }
  };

  const slugify = (input: string) =>
    input
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);

  if (!store.ready) {
    return <div className="h-40 animate-pulse rounded-2xl bg-card-muted" aria-busy />;
  }

  return (
    <div className="space-y-6">
      <header className="rounded-[1.5rem] border border-border/60 bg-[radial-gradient(90%_80%_at_100%_0%,_color-mix(in_srgb,var(--orange-500)_14%,transparent),_transparent_55%),var(--card)] p-5 sm:p-6">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-text">Geography</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">States and locations</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Edit places, merge duplicates, and choose where each category works. Save, then publish with a
          change note.
        </p>
        <p className="mt-3 text-sm font-semibold text-foreground">
          Live version: {store.publishedVersion === 0 ? 'none yet (built-in places)' : `v${store.publishedVersion}`}
          {store.unsaved ? ' · unsaved changes' : ''}
        </p>
        {!canEdit ? <p className="mt-3 text-sm font-semibold text-danger">View only · {role}</p> : null}
      </header>

      {store.error ? <p className="text-sm font-medium text-danger">{store.error}</p> : null}

      <div className="flex flex-wrap gap-2">
        <Button disabled={!canEdit || busy || !store.unsaved} onClick={() => void run(store.saveChanges, 'Geography draft saved.')}>
          Save draft
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            const blob = new Blob([store.exportCsv()], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = 'askalert-geo-nodes.csv';
            anchor.click();
            URL.revokeObjectURL(url);
          }}
        >
          Export CSV
        </Button>
        <label
          className={cn(
            'inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-border px-4 text-sm font-bold',
            !canEdit && 'opacity-50',
          )}
        >
          Import CSV
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            disabled={!canEdit}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              void file.text().then((csv) => local(store.importCsv(csv), 'Imported places. Save the draft to keep them.'));
            }}
          />
        </label>
        <Button
          variant="ghost"
          disabled={!canEdit}
          onClick={() => {
            if (!window.confirm('Replace the draft with the built-in places? Unsaved edits are lost.')) return;
            store.resetToBuiltIn();
            setMessage('Draft reset to the built-in places. Save to keep it.');
          }}
        >
          Reset to built-in places
        </Button>
        {store.hasBrowserDraft ? (
          <Button variant="secondary" disabled={!canEdit || busy} onClick={() => void run(store.importBrowserDraft, 'Imported the geography draft from this browser.')}>
            Import draft from this browser
          </Button>
        ) : null}
      </div>

      <div className="grid gap-5 xl:grid-cols-[14rem_minmax(0,1.15fr)_minmax(16rem,0.9fr)]">
        <aside className="rounded-2xl border border-border/60 bg-card p-3">
          <p className="px-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">States</p>
          <ul className="mt-2 space-y-1">
            {states.map((stateNode) => (
              <li key={stateNode.id}>
                <button
                  type="button"
                  className={cn(
                    'w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold',
                    stateNode.slug === stateSlug ? 'bg-orange-500/15 text-navy-950' : 'hover:bg-card-muted',
                  )}
                  onClick={() => {
                    setStateSlug(stateNode.slug);
                    setSelectedId(null);
                    setPickerValue({ stateSlug: stateNode.slug, locationSlug: '' });
                  }}
                >
                  {stateNode.name}
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="space-y-4">
          <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold">Locations</h2>
              <p className="text-xs text-muted-foreground">
                {locations.length} in {stateSlug}
              </p>
            </div>
            <ul className="mt-3 max-h-64 space-y-1 overflow-auto">
              {locations.map((node) => (
                <li key={node.id}>
                  <button
                    type="button"
                    className={cn(
                      'flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm',
                      selected?.id === node.id ? 'bg-orange-500/15 font-bold' : 'hover:bg-card-muted',
                    )}
                    onClick={() => setSelectedId(node.id)}
                  >
                    <span>
                      {node.name}
                      {node.isStatewide ? ' · statewide' : ''}
                      {node.status === 'archived' ? ' · archived' : ''}
                    </span>
                    <span className="text-xs text-muted-foreground">{node.slug}</span>
                  </button>
                </li>
              ))}
            </ul>

            {canEdit ? (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-border/50 pt-4">
                <Input label="New location name" value={newName} onChange={(event) => setNewName(event.target.value)} />
                <Button
                  className="self-end"
                  onClick={() => {
                    const name = newName.trim();
                    if (!name) {
                      setError('Enter a location name.');
                      return;
                    }
                    const parent = states.find((item) => item.slug === stateSlug);
                    if (!parent) {
                      setError('Pick a state first.');
                      return;
                    }
                    const node: GeoNode = {
                      id: `geo_${slugify(name)}_${Date.now()}`,
                      parentId: parent.id,
                      level: 'area',
                      slug: slugify(name),
                      name,
                      aliases: [],
                      lat: null,
                      lng: null,
                      isStatewide: false,
                      status: 'active',
                      sort: locations.length + 1,
                    };
                    store.upsertNode(node);
                    setNewName('');
                    setSelectedId(node.id);
                    local({ ok: true }, `Added ${name}. Save the draft to keep it.`);
                  }}
                >
                  Add location
                </Button>
              </div>
            ) : null}
          </div>

          {selected ? (
            <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
              <h3 className="text-base font-extrabold">Edit location</h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Input
                  label="Name"
                  value={selected.name}
                  disabled={!canEdit || selected.isStatewide}
                  onChange={(event) => store.upsertNode({ ...selected, name: event.target.value })}
                />
                <Input label="Slug" value={selected.slug} disabled hint="Slug stays stable for redirects." />
              </div>
              <Input
                className="mt-3"
                label="Aliases (comma separated)"
                value={selected.aliases.join(', ')}
                disabled={!canEdit}
                onChange={(event) =>
                  store.upsertNode({
                    ...selected,
                    aliases: event.target.value
                      .split(',')
                      .map((item) => item.trim())
                      .filter(Boolean),
                  })
                }
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={!canEdit || selected.isStatewide}
                  onClick={() => local(store.archiveNode(selected.id), `Archived ${selected.name}. Save the draft to keep it.`)}
                >
                  Archive
                </Button>
              </div>

              {!selected.isStatewide ? (
                <div className="mt-4 border-t border-border/50 pt-4">
                  <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Merge into</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <select
                      className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm"
                      value={mergeTargetId}
                      disabled={!canEdit}
                      onChange={(event) => setMergeTargetId(event.target.value)}
                    >
                      <option value="">Pick target</option>
                      {locations
                        .filter((node) => node.id !== selected.id && !node.isStatewide)
                        .map((node) => (
                          <option key={node.id} value={node.id}>
                            {node.name}
                          </option>
                        ))}
                    </select>
                    <Button
                      variant="secondary"
                      disabled={!canEdit || !mergeTargetId}
                      onClick={() => {
                        const result = store.mergeNodes(selected.id, mergeTargetId);
                        if (result.ok) {
                          setSelectedId(mergeTargetId);
                          setMergeTargetId('');
                        }
                        local(result, 'Merged. A redirect is saved. Save the draft to keep it.');
                      }}
                    >
                      Merge
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
            <h3 className="text-base font-extrabold">Publish geography</h3>
            <Input
              className="mt-3"
              label="Change note"
              value={changeNote}
              disabled={!canPublish}
              onChange={(event) => setChangeNote(event.target.value)}
            />
            <Button
              className="mt-3"
              disabled={!canPublish || busy || changeNote.trim() === ''}
              onClick={() =>
                void run(async () => {
                  const result = await store.publish(changeNote);
                  if (result.ok) setChangeNote('');
                  return result;
                }, 'Published geography.')
              }
            >
              Publish
            </Button>
            <ul className="mt-4 space-y-2 text-sm">
              {store.versions.slice(0, 6).map((version) => (
                <li
                  key={version.version}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2"
                >
                  <span>
                    v{version.version} · {version.changeNote}
                  </span>
                  {version.version !== store.publishedVersion ? (
                    <button
                      type="button"
                      className="min-h-11 text-xs font-bold text-orange-700 disabled:opacity-40"
                      disabled={!canPublish || busy}
                      onClick={() => {
                        if (!window.confirm(`Roll back geography to v${version.version}? It is published again as a new version.`)) return;
                        void run(() => store.rollback(version.version), `Rolled back to v${version.version}.`);
                      }}
                    >
                      Roll back
                    </button>
                  ) : (
                    <span className="text-xs font-bold text-success">Live</span>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
            <h3 className="text-base font-extrabold">Where each category works</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose places below. A category with no places picked works everywhere. Once places are picked,
              it only works in those places.
            </p>
            <select
              className="mt-3 min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
              value={activeCategory}
              disabled={!canEdit}
              onChange={(event) => setActivationCategory(event.target.value)}
            >
              {categoryOptions.map((item) => (
                <option key={item.category_slug} value={item.category_slug}>
                  {item.category_name}
                </option>
              ))}
            </select>
            <div className="mt-3 flex flex-wrap gap-2">
              {locations
                .filter((node) => !node.isStatewide && node.status === 'active')
                .map((node) => {
                  const active = (store.draft.categoryActivation[activeCategory] ?? []).includes(node.slug);
                  return (
                    <button
                      key={node.id}
                      type="button"
                      disabled={!canEdit || !activeCategory}
                      className={cn(
                        'min-h-11 rounded-full border px-3 py-1.5 text-xs font-semibold',
                        active ? 'border-orange-500 bg-orange-500/15 text-navy-950' : 'border-border',
                      )}
                      onClick={() => {
                        const current = store.draft.categoryActivation[activeCategory] ?? [];
                        const next = active ? current.filter((slug) => slug !== node.slug) : [...current, node.slug];
                        store.setActivation(activeCategory, next);
                      }}
                    >
                      {node.name}
                    </button>
                  );
                })}
            </div>
          </div>
        </section>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-border/60 bg-card p-4">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-text">Buyer preview</p>
            <div className="mt-3">
              <LocationSelect nodes={nodes} value={pickerValue} onChange={setPickerValue} locationRule="specific" />
            </div>
          </div>
          <div className="rounded-2xl border border-border/60 bg-card p-4">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-text">Vendor coverage preview</p>
            <div className="mt-3">
              <CoveragePicker
                nodes={nodes}
                caps={{ maxCoverageLocations: 5, allowStatewide: true, maxStates: 2 }}
                value={coverageSlugs}
                onChange={setCoverageSlugs}
                startEmpty
              />
            </div>
          </div>
          <Link href="/catalog-health/" className="block text-sm font-bold text-orange-text">
            See which versions each surface shows →
          </Link>
        </aside>
      </div>

      {error ? <p className="text-sm font-medium text-danger">{error}</p> : null}
      {message ? <p className="text-sm font-medium text-foreground">{message}</p> : null}
    </div>
  );
}
