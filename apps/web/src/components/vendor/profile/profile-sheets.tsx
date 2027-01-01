'use client';

import { useMemo, useState } from 'react';
import { listGeoSeedNodes, type CoveragePlanCaps } from '@askalert/geo';
import { countOf } from '@askalert/core';
import { Button, Input, Sheet } from '@askalert/ui';
import { useCatalogVersion } from '../../../lib/catalog/catalog-sync';
import { addArea, areaName, removeArea, suggestAreas } from '../../../lib/vendor/service-areas';
import type { VendorProfileDraft } from '../../../lib/vendor/types';

type Save = (patch: Partial<VendorProfileDraft>) => Promise<boolean>;
const NOT_SAVED = 'Could not save. Check your connection and try again.';
const ABOUT_MAX = 500;

/** The same text as step 1 of sign-up. */
export function AboutSheet({ text, onSave, onClose }: { text: string; onSave: Save; onClose: () => void }) {
  const [value, setValue] = useState(text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const saved = await onSave({ businessDescription: value.trim() });
    setBusy(false);
    if (saved) onClose();
    else setError(NOT_SAVED);
  };
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }} title="About your work">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="block text-sm font-bold text-foreground">
          What you do, and how long you have done it
          <textarea rows={6} maxLength={ABOUT_MAX} value={value} onChange={(event) => setValue(event.target.value)}
            className="mt-1 w-full rounded-2xl border border-border bg-card p-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
        </label>
        <p className="text-xs text-muted-foreground">{value.length} of {ABOUT_MAX}. Buyers can read it. Phone numbers and links are hidden.</p>
        {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
        <Button type="submit" className="min-h-12 w-full" loading={busy} disabled={value.trim() === text.trim()}>Save</Button>
      </form>
    </Sheet>
  );
}

/** Starts from the saved areas, and saves the whole list. */
export function AreasSheet({ saved, caps, problem, onSave, onClose }: { saved: readonly string[]; caps: CoveragePlanCaps; problem: string | null; onSave: Save; onClose: () => void }) {
  const catalogVersion = useCatalogVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const nodes = useMemo(() => listGeoSeedNodes(), [catalogVersion]);
  const [list, setList] = useState<string[]>([...saved]);
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [all, setAll] = useState<{ name: string; slugs: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const offered = suggestAreas(list, typed, nodes, caps);
  const changed = list.length !== saved.length || list.some((slug) => !saved.includes(slug));

  const add = (slug: string) => {
    const next = addArea(list, slug, nodes, caps);
    setNote(null);
    setAll(null);
    if (next.ok) { setList(next.slugs); setTyped(''); }
    else if ('coversAll' in next) setAll({ name: next.coversAll, slugs: next.slugs });
    else setNote(next.error);
  };
  const save = async () => {
    setBusy(true);
    setNote(null);
    const done = await onSave({ areaSlugs: list });
    setBusy(false);
    if (done) onClose();
    else setNote(NOT_SAVED);
  };
  const pill = 'inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }} title="Service areas">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Buyers in these areas can find you. Tap to add or remove. You have {list.length} of {caps.maxCoverageLocations}.</p>
        {list.length === 0 ? <p className="text-sm font-semibold text-foreground">No areas yet. Add at least one.</p> : (
          <ul aria-label="Your areas" className="flex flex-wrap gap-2">
            {list.map((slug) => (
              <li key={slug}>
                <button type="button" aria-label={`Remove ${areaName(slug, nodes)}`} onClick={() => { setNote(null); setAll(null); setList(removeArea(list, slug)); }} className={`${pill} border-orange-500/50 bg-orange-500/15 text-foreground`}>
                  {areaName(slug, nodes)}<span aria-hidden>×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <Input label="Add an area" type="search" value={typed} placeholder="Type a name" onChange={(event) => setTyped(event.target.value)} />
        {all ? (
          <div role="alertdialog" aria-label={`Cover ${all.name}?`} className="space-y-3 rounded-2xl border border-warning bg-warning/10 p-3">
            <p className="text-sm text-foreground">{all.name} covers every area in the state, so it takes the place of the single areas you have there.</p>
            <div className="flex gap-2">
              <Button type="button" className="min-h-11 flex-1" onClick={() => { setList(all.slugs); setAll(null); setTyped(''); }}>Yes, use it</Button>
              <Button type="button" variant="ghost" className="min-h-11" onClick={() => setAll(null)}>Keep my areas</Button>
            </div>
          </div>
        ) : null}
        {offered.length > 0 ? (
          <ul aria-label="Areas to add" className="flex flex-wrap gap-2">
            {offered.map((node) => <li key={node.id}><button type="button" onClick={() => add(node.slug)} className={`${pill} border-border bg-card text-foreground hover:border-orange-500/50`}>+ {node.name}</button></li>)}
          </ul>
        ) : typed.trim() ? <p className="text-sm text-muted-foreground">No area with that name.</p> : null}
        {note ? <p role="alert" className="text-sm font-semibold text-danger">{note === NOT_SAVED && problem ? problem : note}</p> : null}
        <Button type="button" className="min-h-12 w-full" loading={busy} disabled={!changed || list.length === 0} onClick={() => void save()}>Save {countOf(list.length, 'area')}</Button>
      </div>
    </Sheet>
  );
}
