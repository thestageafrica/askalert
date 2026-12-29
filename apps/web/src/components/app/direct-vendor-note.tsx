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
