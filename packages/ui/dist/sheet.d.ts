import { type ReactNode } from 'react';
export type SheetProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    children: ReactNode;
    className?: string;
    /** A question that must be answered first. It covers the sheet, and the keyboard stays inside it. */
    overlay?: ReactNode;
};
/**
 * It asks to close in four ways only: the X, the Escape key, a swipe down on its top bar, or a tap that starts and ends on the
 * page behind it. A tap, a scroll or a drag inside never does.
 */
export declare function Sheet({ open, onOpenChange, title, children, className, overlay }: SheetProps): import("react").JSX.Element | null;
//# sourceMappingURL=sheet.d.ts.map