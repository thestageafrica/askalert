'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { copyText } from '../../lib/auth/second-step-ui';

export function CopyButton({ text, label = 'Copy', className = '' }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <Button type="button" variant="ghost" className={`min-h-11 ${className}`} onClick={() => void copyText(text).then(setCopied)}>
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </Button>
  );
}
