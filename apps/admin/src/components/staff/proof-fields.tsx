'use client';

import { Input } from '@askalert/ui';

export type Proof = { password: string; code: string };
export const emptyProof: Proof = { password: '', code: '' };

/** Asked again before anything that makes a super admin. Held in memory only. */
export function ProofFields({ proof, onChange }: { proof: Proof; onChange: (next: Proof) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Input label="Your password" type="password" autoComplete="current-password" value={proof.password} onChange={(event) => onChange({ ...proof, password: event.target.value })} />
      <Input label="Your authenticator code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={proof.code} onChange={(event) => onChange({ ...proof, code: event.target.value.replace(/\D/g, '') })} />
    </div>
  );
}
