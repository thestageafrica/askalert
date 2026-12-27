'use client';

import { useId } from 'react';

export function CodeField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-semibold text-foreground">
        {label}
      </label>
      <input
        id={id}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))}
        className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base tracking-widest text-foreground"
      />
    </div>
  );
}
