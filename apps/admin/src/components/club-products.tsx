'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { clubError, editorSchema, nairaToKobo, type ClubBatches, type ClubEditor } from '../lib/club';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { clubAdminCall } from './club-admin-shared';
import { FormSection, LongText, RowsEditor, SaveBar, Tick, mayLeave, useUnsaved } from './club-form';
import { AdminClubPicture, ImageManager } from './club-images';
import { ClubPreview } from './club-preview';
import { EmptyState, ErrorState, LoadingRows, Notice, Panel, SearchField, StatusBadge } from './admin-ui';
import { Gate } from './gate';

type Side = 'import' | 'export';
type Suppliers = ClubBatches['suppliers'];

const start = (editor: ClubEditor | null, side: Side) => {
  const p = editor?.product;
  return {
    name: p?.name ?? '', description: p?.description ?? '', category: p?.category ?? '', unit_label: p?.unit_label ?? 'unit', carton: String(p?.units_per_carton ?? 1), min: String(p?.min_units ?? 1), max: String(p?.max_units ?? 10),
    supplier: p?.supplier_id ?? '', published: p?.published ?? false, side: p?.side ?? side,
    about: p?.details.about ?? '', country: p?.details.supplier_country ?? '', origin: p?.details.origin_state ?? '', hub: p?.details.hub_address ?? '', hours: p?.details.pickup_hours ?? '', unfilled: p?.details.if_not_filled ?? '', damaged: p?.details.if_damaged ?? '',
    specs: p?.details.specs ?? [], checks: (p?.details.checks ?? []).map((text) => ({ text })), faq: p?.details.faq ?? [],
    variants: (editor?.variants ?? []).map((v) => ({ size: v.size, colour: v.colour, max: v.max_per_member === null ? '' : String(v.max_per_member) })),
  };
};
export type ProductForm = ReturnType<typeof start>;
const whole = (text: string) => (/^\d{1,6}$/.test(text.trim()) ? Number(text) : 0);

/** What is wrong with the form, in words. The server checks again. */
export function productErrors(f: ProductForm): string[] {
  const options = f.variants.map((v) => `${v.size.trim().toLowerCase()}|${v.colour.trim().toLowerCase()}`);
  return [
    f.name.trim().length < 3 ? 'Name: at least 3 characters.' : '',
    f.category.trim().length < 2 ? 'Category: at least 2 characters.' : '',
    !whole(f.carton) || !whole(f.min) || !whole(f.max) ? 'Unit limits: whole numbers of 1 or more.' : whole(f.min) > whole(f.max) ? 'Fewest units is more than the most units.' : '',
    options.includes('|') ? 'Options: each needs a size or a colour.' : new Set(options).size < options.length ? 'Options: two are the same.' : '',
    f.variants.some((v) => v.max.trim() && !whole(v.max)) ? 'Options: the limit is a whole number, or empty.' : '',
    f.specs.some((s) => !s.label.trim() || !s.value.trim()) ? 'Specifications: fill both boxes or remove the row.' : '',
    f.faq.some((q) => !q.q.trim() || !q.a.trim()) ? 'Questions: fill both boxes or remove the row.' : '',
  ].filter(Boolean);
}

function Comparison({ product, claim, onSaved }: { product: string; claim: ClubEditor['claim']; onSaved: () => void }) {
  const [v, setV] = useState({ price: claim ? String(claim.compare_minor / 100) : '', with: claim?.compared_with ?? '', note: claim?.evidence_note ?? '', date: claim?.evidence_date ?? '' });
  const [notice, setNotice] = useState<string | null>(null);
  const save = async (clear: boolean) => {
    const price = nairaToKobo(v.price);
    if (!clear && !price) return setNotice('Write the other price in whole naira.');
    const res = await clubAdminCall('admin_save_club_price_claim', { p_product: product, p_compare_minor: clear ? null : price, p_compared_with: v.with, p_note: v.note, p_date: v.date || null });
    setNotice(res.error ? clubError(res.error) : clear ? 'Removed.' : 'Saved.');
    if (!res.error) onSaved();
  };
  return (
    <Panel title="Price comparison" description="Shown only while the switch “show price comparisons” is on and the evidence is recent. The page says what it was compared with and when.">
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
        <Input label="The other price, naira" inputMode="numeric" value={v.price} onChange={(event) => setV({ ...v, price: event.target.value })} />
        <Input label="Compared with" hint="For example: the same model at a shop in Computer Village" value={v.with} maxLength={120} onChange={(event) => setV({ ...v, with: event.target.value })} />
        <Input label="Date checked" type="date" value={v.date} onChange={(event) => setV({ ...v, date: event.target.value })} />
        <LongText label="Evidence" hint="Where the price was seen and what proof is kept. Members do not see this." value={v.note} max={1000} rows={3} onChange={(note) => setV({ ...v, note })} />
        <div className="flex gap-2 sm:col-span-2"><Button type="submit">Save comparison</Button>{claim ? <Button type="button" variant="ghost" onClick={() => void save(true)}>Remove it</Button> : null}</div>
        {notice ? <Notice className="sm:col-span-2">{notice}</Notice> : null}
      </form>
    </Panel>
  );
}

function ProductEditor({ id, side, suppliers, onClose, onSaved }: { id: string | null; side: Side; suppliers: Suppliers; onClose: () => void; onSaved: (id: string) => Promise<void> }) {
  const { role } = useAdminStore();
  const edits = can(role, 'admin_save_club_product');
  const boss = can(role, 'admin_save_club_price_claim');
  const [editor, setEditor] = useState<ClubEditor | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [base, setBase] = useState<ProductForm | null>(id ? null : start(null, side));
  const [form, setForm] = useState<ProductForm | null>(base);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  useUnsaved(dirty);

  const read = useCallback(async () => {
    if (!id) return null;
    const res = await clubAdminCall('admin_club_editor', { p_product: id });
    const parsed = editorSchema.safeParse(res.data);
    if (parsed.success) setEditor(parsed.data);
    setFailed(parsed.success ? null : clubError(res.error ?? ''));
    return parsed.success ? parsed.data : null;
  }, [id]);
  const load = useCallback(async () => {
    const found = await read();
    if (!found) return;
    const next = start(found, side);
    setBase(next);
    setForm(next);
  }, [read, side]);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <ErrorState message={failed} onRetry={() => void load()} />;
  if (!form) return <LoadingRows rows={5} />;
  const set = <K extends keyof ProductForm>(key: K) => (value: ProductForm[K]) => setForm({ ...form, [key]: value });
  const box = (key: 'name' | 'category' | 'unit_label' | 'carton' | 'min' | 'max' | 'country' | 'origin' | 'hours') => ({ value: form[key], onChange: (event: { target: { value: string } }) => set(key)(event.target.value) });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = productErrors(form);
    setErrors(wrong);
    if (wrong.length) return;
    setBusy(true);
    const res = await clubAdminCall('admin_save_club_product', { p_id: id, p_data: {
      name: form.name, description: form.description, category: form.category, unit_label: form.unit_label, units_per_carton: whole(form.carton), min_units: whole(form.min), max_units: whole(form.max), published: form.published, side: form.side,
      ...(boss ? { supplier_id: form.supplier || null } : {}),
      details: { about: form.about, supplier_country: form.country, ...(form.side === 'export' ? { origin_state: form.origin } : {}), hub_address: form.hub, pickup_hours: form.hours, if_not_filled: form.unfilled, if_damaged: form.damaged, specs: form.specs, checks: form.checks.map((c) => c.text), faq: form.faq },
      variants: form.variants.map((v) => ({ size: v.size, colour: v.colour, max_per_member: v.max.trim() ? whole(v.max) : null })),
    } });
    setBusy(false);
    if (res.error) return setErrors([clubError(res.error)]);
    setBase(form);
    await onSaved(res.data as string);
  };

  return (
    <div className="space-y-5">
      <Panel title={id ? form.name || 'Product' : 'New product'} description={id ? undefined : 'Save it first, then add pictures.'} actions={<><StatusBadge tone={form.published ? 'success' : 'neutral'}>{form.published ? 'Published' : 'Not published'}</StatusBadge>{id ? <Button type="button" variant="secondary" onClick={() => setPreview(!preview)}>Preview</Button> : null}<Button type="button" variant="ghost" onClick={() => mayLeave(dirty) && onClose()}>Close</Button></>}>
        <form className="space-y-6" noValidate onSubmit={(event) => void save(event)}>
          <fieldset disabled={!edits} className="space-y-6">
            <FormSection title="Basics">
              <Input label="Name" maxLength={120} {...box('name')} />
              <Input label="Category" maxLength={60} {...box('category')} />
              <LongText label="Short description" hint="Shown on the card and at the top of the page." value={form.description} max={1000} rows={3} onChange={set('description')} />
              <LongText label="Full description" value={form.about} max={6000} rows={8} onChange={set('about')} />
              {boss ? <Select label="Supplier (staff only)" value={form.supplier} onChange={(event) => set('supplier')(event.target.value)} options={[{ value: '', label: 'None chosen' }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]} /> : null}
              <Input label="Country it comes from" maxLength={60} {...box('country')} />
              {form.side === 'export' ? <Input label="State it comes from" hint="For example Ogun. Shown on the card and on the public page." maxLength={40} {...box('origin')} /> : null}
            </FormSection>
            <FormSection title="Units and options" hint="A checked business may get a higher limit.">
              <Input label="What one is called" hint="For example unit, pair or carton" maxLength={30} {...box('unit_label')} />
              <Input label="In a carton" type="number" min={1} {...box('carton')} />
              <Input label="Fewest a member can order" type="number" min={1} {...box('min')} />
              <Input label="Most a member can order" type="number" min={1} {...box('max')} />
              <RowsEditor label="Options" rows={form.variants} max={40} blank={{ size: '', colour: '', max: '' }} boxes={[{ key: 'size', label: 'Size' }, { key: 'colour', label: 'Colour' }, { key: 'max', label: 'Most per member (empty for no limit)' }]} onChange={set('variants')} />
            </FormSection>
            <FormSection title="Specifications and checks">
              <RowsEditor label="Specifications" rows={form.specs} max={30} blank={{ label: '', value: '' }} boxes={[{ key: 'label', label: 'Name' }, { key: 'value', label: 'Value', wide: true }]} onChange={set('specs')} />
              <RowsEditor label="Checks done" rows={form.checks} max={15} blank={{ text: '' }} boxes={[{ key: 'text', label: 'Check' }]} onChange={set('checks')} />
            </FormSection>
            <FormSection title="Pickup and promises" hint="A shipment can say something different.">
              <LongText label="Hub address" value={form.hub} max={300} rows={2} onChange={set('hub')} />
              <Input label="Pickup hours" maxLength={200} {...box('hours')} />
              <LongText label="If the shipment does not fill" value={form.unfilled} max={1000} rows={3} onChange={set('unfilled')} />
              <LongText label="If goods arrive damaged" value={form.damaged} max={1000} rows={3} onChange={set('damaged')} />
              <RowsEditor label="Questions" rows={form.faq} max={15} blank={{ q: '', a: '' }} boxes={[{ key: 'q', label: 'Question' }, { key: 'a', label: 'Answer', wide: true }]} onChange={set('faq')} />
            </FormSection>
            <Tick label="Published: members can see it" checked={form.published} onChange={set('published')} />
            <SaveBar dirty={dirty} busy={busy} errors={errors} label="Save product">{dirty && id ? <Button type="button" variant="ghost" onClick={() => { setForm(base); setErrors([]); }}>Undo changes</Button> : null}</SaveBar>
          </fieldset>
        </form>
      </Panel>
      {id && preview ? <ClubPreview key={JSON.stringify(base) + (editor?.images.length ?? 0)} id={id} onClose={() => setPreview(false)} /> : null}
      {id && editor ? <Panel title="Pictures"><ImageManager kind="product" owner={id} images={editor.images} onChange={async () => void (await read())} /></Panel> : null}
      {id && editor && boss && form.side === 'import' ? <Comparison key={editor.claim?.evidence_date ?? 'none'} product={id} claim={editor.claim} onSaved={() => void read()} /> : null}
    </div>
  );
}

function SupplierForm({ onSaved }: { onSaved: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
      event.preventDefault();
      void clubAdminCall('admin_save_club_supplier', { p_id: null, p_name: name, p_notes: notes }).then(async (res) => {
        setNotice(res.error ? clubError(res.error) : 'Supplier added.');
        if (res.error) return;
        setName('');
        setNotes('');
        await onSaved();
      });
    }}>
      <Input label="Supplier name" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
      <Input label="Notes" value={notes} maxLength={1000} onChange={(event) => setNotes(event.target.value)} />
      <div className="sm:col-span-2"><Gate rpc="admin_save_club_supplier"><Button type="submit" variant="secondary" disabled={name.trim().length < 2}>Add supplier</Button></Gate></div>
      {notice ? <Notice className="sm:col-span-2">{notice}</Notice> : null}
    </form>
  );
}

export function ClubProducts({ side, data, onChange }: { side: Side; data: ClubBatches; onChange: () => Promise<void> }) {
  const { role } = useAdminStore();
  const [open, setOpen] = useState<{ id: string | null } | null>(null);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const mine = data.products.filter((p) => p.side === side);
  const shown = mine.filter((p) => `${p.name} ${p.category}`.toLowerCase().includes(search.trim().toLowerCase()));

  if (open) return <ProductEditor key={open.id ?? 'new'} id={open.id} side={side} suppliers={data.suppliers} onClose={() => { setOpen(null); void onChange(); }} onSaved={async (id) => { await onChange(); setOpen({ id }); }} />;
  const copy = async (id: string) => {
    const res = await clubAdminCall('admin_duplicate_club', { p_kind: 'product', p_id: id });
    setNotice(res.error ? clubError(res.error) : 'Copied. The copy is not published and has no pictures.');
    if (!res.error) await onChange();
  };
  return (
    <div className="space-y-5">
      <Panel title="Products" description={`${mine.length} on this side.`} actions={<Gate rpc="admin_save_club_product"><Button type="button" onClick={() => setOpen({ id: null })}>New product</Button></Gate>}>
        <div className="space-y-4">
          {notice ? <Notice>{notice}</Notice> : null}
          {mine.length > 6 ? <SearchField label="Find a product" value={search} onChange={setSearch} /> : null}
          {shown.length === 0 ? <EmptyState title={mine.length ? 'No match' : 'No products yet'} /> : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((p) => (
                <li key={p.id} className="flex flex-col overflow-hidden rounded-2xl border border-border">
                  <AdminClubPicture image={p.cover} className="aspect-[16/9] w-full" />
                  <div className="flex flex-1 flex-col gap-2 p-3 text-sm">
                    <p className="font-extrabold">{p.name}</p>
                    <p className="text-muted-foreground">{p.category} · {p.images} picture{p.images === 1 ? '' : 's'} shown{p.demo ? ' · demonstration' : ''}</p>
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2"><StatusBadge tone={p.published ? 'success' : 'neutral'}>{p.published ? 'Published' : 'Not published'}</StatusBadge>
                      <span><Button type="button" variant="ghost" className="px-3" onClick={() => setOpen({ id: p.id })}>{can(role, 'admin_save_club_product') ? 'Edit' : 'View'}</Button><Gate rpc="admin_duplicate_club"><Button type="button" variant="ghost" className="px-3" onClick={() => void copy(p.id)}>Duplicate</Button></Gate></span></div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
      {can(role, 'admin_save_club_supplier') && side === 'import' ? <Panel title="Suppliers" description={data.suppliers.map((s) => s.name).join(', ') || 'None yet.'}><SupplierForm onSaved={onChange} /></Panel> : null}
    </div>
  );
}
