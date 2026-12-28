'use client';

import { useCallback, useRef, type ReactNode } from 'react';
import { Button, Sheet } from '@askalert/ui';
import { LockGlyph } from './security-icons';

/** "Check it is you" for one action: a bottom sheet on a phone, a dialog on a wider screen. Escape closes it. */
export function StepUpDialog({ open, onClose, intro, confirmLabel, danger = false, busy, notice, onConfirm, children }: {
  open: boolean;
  onClose: () => void;
  intro: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  notice: string | null;
  onConfirm: () => void;
  children: ReactNode;
}) {
  // The sheet moves focus whenever this function changes, so it must not.
  const close = useRef(onClose);
  close.current = onClose;
  const onOpenChange = useCallback((next: boolean) => {
    if (!next) close.current();
  }, []);

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Check it is you">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm();
        }}
      >
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <LockGlyph className="mt-1 size-4 shrink-0" />
          {intro}
        </p>
        {children}
        {notice ? (
          <p role="alert" className="text-sm font-semibold text-notice-danger-text">
            {notice}
          </p>
        ) : null}
        {/* Something that cannot be undone never gets the main button. */}
        <Button type="submit" variant={danger ? 'secondary' : 'primary'} className="min-h-11 w-full" loading={busy}>
          {confirmLabel}
        </Button>
      </form>
    </Sheet>
  );
}
