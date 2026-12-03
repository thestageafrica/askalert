'use client';

import { useId, type TextareaHTMLAttributes } from 'react';
import { cn } from '@askalert/ui';

type TextAreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  hint?: string;
  error?: string;
};

/** Same look as the shared Input, for longer text. */
export function TextArea({ label, hint, error, className, id, ...props }: TextAreaProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const noteId = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;

  return (
    <label className="flex w-full flex-col gap-1.5 text-sm text-foreground" htmlFor={fieldId}>
      <span className="font-medium">{label}</span>
      <textarea
        id={fieldId}
        rows={3}
        aria-invalid={error ? true : undefined}
        aria-describedby={noteId}
        className={cn(
          'min-h-24 w-full rounded-xl border border-border bg-surface px-3 py-2 text-base text-navy-900',
          'placeholder:text-navy-700/50',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
          'focus-visible:ring-offset-background',
          'disabled:cursor-not-allowed disabled:opacity-60',
          'dark:bg-navy-900 dark:text-surface dark:placeholder:text-surface/40',
          error ? 'border-danger' : null,
          className,
        )}
        {...props}
      />
      {error ? (
        <span id={`${fieldId}-error`} className="text-danger">
          {error}
        </span>
      ) : hint ? (
        <span id={`${fieldId}-hint`} className="text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </label>
  );
}
