'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { recoveryFileText } from '../../lib/auth/account-mfa';
import { CopyButton } from './copy-button';

/** Shown once, straight from the reply. Nothing keeps them in the browser. */
export function RecoveryCodes({ codes, onSaved }: { codes: string[]; onSaved: () => void }) {
  const [saved, setSaved] = useState(false);

  const download = () => {
    const url = URL.createObjectURL(new Blob([recoveryFileText(codes)], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-bold text-foreground">Recovery codes</h3>
      <p className="text-sm text-foreground">If you lose your authenticator app, one of these gets you in. Each works once. You will not see them again.</p>
      <ul className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-card-muted p-3 font-mono text-sm text-foreground">
        {codes.map((code) => (
          <li key={code} className="break-all">{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={codes.join('\n')} label="Copy all" />
        <Button type="button" variant="ghost" className="min-h-11" onClick={download}>
          Download
        </Button>
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold text-foreground">
        <input type="checkbox" className="size-5 accent-orange-500" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
        I saved these
      </label>
      <Button type="button" className="min-h-11 w-full" disabled={!saved} onClick={onSaved}>
        Finish
      </Button>
    </div>
  );
}
