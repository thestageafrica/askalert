import { useId } from 'react';

export function RememberDevice({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border p-3">
      <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-orange-500" checked={checked} aria-describedby={id} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <span className="block text-sm font-semibold text-foreground">Remember this device for 30 days</span>
        <span id={id} className="block text-xs text-muted-foreground">You will skip this step on this device.</span>
      </span>
    </label>
  );
}
