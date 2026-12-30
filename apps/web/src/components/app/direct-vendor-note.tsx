'use client';

import { Button } from '@askalert/ui';
import type { DirectVendor } from '../../lib/app/direct-vendor';

/** Says who gets the request when it was opened from a vendor's own link. */
export function DirectVendorNote({ vendor, onRemove }: { vendor: DirectVendor | null; onRemove: () => void }) {
  if (!vendor) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] border border-orange-500/40 bg-orange-500/10 p-4">
      <p className="min-w-0 text-sm text-foreground">
        {vendor.open ? <>This request goes to <strong className="font-extrabold">{vendor.name}</strong> only.</> : 'That vendor is not taking requests right now. We will ask other vendors for you.'}
      </p>
      {vendor.open ? <Button type="button" variant="secondary" className="min-h-11" onClick={onRemove}>Ask other vendors instead</Button> : null}
    </div>
  );
}

/** The strip on a request for one chosen vendor. Null vendor: they cannot be asked now. */
export function AskingOnly({ vendor, onChange }: { vendor: { name: string } | null; onChange: () => void }) {
  return (
    <div role="status" className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-orange-500/40 bg-orange-500/10 py-1 pl-4 pr-2">
      <p className="flex min-w-0 items-center gap-2 text-sm font-bold text-foreground">
        {vendor ? (
          <>
            <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
            <span className="min-w-0 break-words">Asking {vendor.name} only</span>
          </>
        ) : 'That vendor is not available now. We will ask other vendors for you.'}
      </p>
      {vendor ? <button type="button" onClick={onChange} className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-bold text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">Change</button> : null}
    </div>
  );
}
