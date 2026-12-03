import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from './lib/cn';

export type ScrollAreaProps = HTMLAttributes<HTMLDivElement> & {
  children: ReactNode;
  /** horizontal | vertical | both — default both */
  axis?: 'x' | 'y' | 'both';
};

/**
 * Portable fine scrollbar for admin, buyer app, and public pages.
 * Uses the shared `.aa-scroll` tokens from styles.css.
 */
export const ScrollArea = forwardRef<HTMLDivElement, ScrollAreaProps>(
  function ScrollArea({ children, className, axis = 'both', ...rest }, ref) {
    return (
      <div
        {...rest}
        ref={ref}
        className={cn(
          'aa-scroll min-h-0',
          axis === 'y' && 'overflow-y-auto overflow-x-hidden',
          axis === 'x' && 'overflow-x-auto overflow-y-hidden',
          axis === 'both' && 'overflow-auto',
          className,
        )}
      >
        {children}
      </div>
    );
  },
);
