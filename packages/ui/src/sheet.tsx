'use client';

import { useEffect, useRef, type ReactNode, type TouchEvent } from 'react';
import { cn } from './lib/cn';

export type SheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  className?: string;
  /** A question that must be answered first. It covers the sheet, and the keyboard stays inside it. */
  overlay?: ReactNode;
};

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

/** How many sheets are open. The page behind scrolls again when the last one has closed. */
let locks = 0;
let overflowBefore = '';
function lockPage(): () => void {
  if (locks === 0) {
    overflowBefore = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
  }
  locks += 1;
  return () => {
    locks -= 1;
    if (locks === 0) document.documentElement.style.overflow = overflowBefore;
  };
}

/** Keeps the sheet in the part of the screen the on-screen keyboard leaves free. */
function followKeyboard(root: HTMLElement): () => void {
  const view = window.visualViewport;
  if (!view) return () => undefined;
  const fit = () => {
    const keyboard = view.scale <= 1.01 && window.innerHeight - view.height > 80;
    root.style.top = keyboard ? `${view.offsetTop}px` : '';
    root.style.bottom = keyboard ? 'auto' : '';
    root.style.height = keyboard ? `${view.height}px` : '';
  };
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', fit);
  fit();
  return () => {
    view.removeEventListener('resize', fit);
    view.removeEventListener('scroll', fit);
  };
}

/**
 * It asks to close in four ways only: the X, the Escape key, a swipe down on its top bar, or a tap that starts and ends on the
 * page behind it. A tap, a scroll or a drag inside never does.
 */
export function Sheet({ open, onOpenChange, title, children, className, overlay }: SheetProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const pressedBehind = useRef(false);
  // Parents pass a new function each time they draw. It is read when needed, so a redraw never sets the sheet up again.
  const change = useRef(onOpenChange);
  useEffect(() => {
    change.current = onOpenChange;
  });

  useEffect(() => {
    const root = rootRef.current;
    if (!open || !root) {
      return;
    }
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        change.current(false);
        return;
      }
      const area = root.querySelector<HTMLElement>('[data-sheet-overlay]') ?? panelRef.current;
      if (event.key !== 'Tab' || !area) {
        return;
      }
      const nodes = Array.from(area.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (node) => !node.hasAttribute('disabled') && node.tabIndex !== -1,
      );
      if (nodes.length === 0) {
        event.preventDefault();
        return;
      }
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      const outside = !area.contains(document.activeElement) || document.activeElement === area;
      if (event.shiftKey && (outside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (outside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    const unlock = lockPage();
    const unfollow = followKeyboard(root);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      unlock();
      unfollow();
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, [open]);

  // On opening, and when the sheet moves on to a step with another title: start at the top, and let a screen reader read the title.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus({ preventScroll: true });
    panelRef.current?.scrollTo?.({ top: 0 });
  }, [open, title]);

  if (!open) {
    return null;
  }

  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    swipe.current = touch && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
  };

  const onTouchEnd = (event: TouchEvent) => {
    const start = swipe.current;
    const end = event.changedTouches[0];
    swipe.current = null;
    if (start && end && end.clientY - start.y > 80 && end.clientY - start.y > Math.abs(end.clientX - start.x)) {
      onOpenChange(false);
    }
  };

  return (
    <div ref={rootRef} className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label="Close sheet"
        className="absolute inset-0 touch-none bg-navy-950/50"
        onPointerDown={() => {
          pressedBehind.current = true;
        }}
        onClick={(event) => {
          // A press that began inside the sheet does not count. detail is 0 for the keyboard and for assistive technology.
          const own = pressedBehind.current || event.detail === 0;
          pressedBehind.current = false;
          if (own) onOpenChange(false);
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onPointerDown={() => {
          pressedBehind.current = false;
        }}
        className={cn(
          'relative z-10 w-full max-w-lg rounded-t-2xl border border-border bg-card p-5 shadow-xl outline-none',
          'sm:rounded-2xl',
          'max-h-[85%] overflow-y-auto overscroll-contain',
          className,
        )}
      >
        <div
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          className="sticky -top-5 z-10 -mx-5 -mt-5 mb-4 touch-none rounded-t-2xl bg-card px-5 pb-1 pt-5"
        >
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-lg font-bold text-foreground">{title}</h2>
            <button
              type="button"
              aria-label="Close"
              className={cn(
                'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full',
                'text-muted-foreground hover:bg-card-muted hover:text-foreground',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )}
              onClick={() => onOpenChange(false)}
            >
              <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
        {children}
      </div>
      {overlay ? (
        <div data-sheet-overlay className="absolute inset-0 z-20 flex items-center justify-center bg-navy-950/50 p-5">
          {overlay}
        </div>
      ) : null}
    </div>
  );
}
