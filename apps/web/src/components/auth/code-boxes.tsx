'use client';

import { useEffect, useId, useRef } from 'react';
import { CODE_LENGTH, eraseDigit, typeDigits, type Boxes } from '../../lib/auth/second-step-ui';

/** Six digit boxes. Paste or autofill fills them all; the sixth digit can send the code by itself. */
export function CodeBoxes({ label, value, onChange, onComplete, error, disabled = false, autoFocus = false }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  error?: string | null;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const id = useId();
  const boxes = useRef<(HTMLInputElement | null)[]>([]);

  // A frame later, so that a dialog which moves focus as it opens has already done so.
  useEffect(() => {
    if (!autoFocus) return;
    const frame = window.requestAnimationFrame(() => boxes.current[0]?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocus]);

  // Sending the code disables the boxes and loses the cursor; a refusal gives it back.
  useEffect(() => {
    if (error && !disabled) boxes.current[0]?.focus();
  }, [error, disabled]);

  const apply = (next: Boxes) => {
    if (next.value !== value) onChange(next.value);
    boxes.current[next.focus]?.focus();
    if (next.complete) onComplete?.(next.value);
  };

  return (
    <fieldset disabled={disabled} aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-1 text-sm font-semibold text-foreground">{label}</legend>
      <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <input
            key={i}
            ref={(element) => {
              boxes.current[i] = element;
            }}
            aria-label={`Digit ${i + 1} of ${CODE_LENGTH}`}
            aria-invalid={error ? true : undefined}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            value={value[i] ?? ''}
            onFocus={(event) => event.target.select()}
            onChange={(event) => {
              const typed = event.target.value;
              // A box that already had a digit hands back both; keep the new one.
              apply(typeDigits(value, i, typed.length === 2 && value[i] ? typed.replace(value[i], '') : typed));
            }}
            onPaste={(event) => {
              event.preventDefault();
              apply(typeDigits(value, i, event.clipboardData.getData('text')));
            }}
            onKeyDown={(event) => {
              if (event.key === 'Backspace') {
                event.preventDefault();
                apply(eraseDigit(value, i));
              } else if (event.key === 'ArrowLeft') boxes.current[i - 1]?.focus();
              else if (event.key === 'ArrowRight') boxes.current[i + 1]?.focus();
            }}
            className={`h-12 w-full min-w-0 rounded-xl border bg-background text-center text-xl font-bold text-foreground disabled:opacity-60 ${error ? 'border-2 border-notice-danger-text' : 'border-border'}`}
          />
        ))}
      </div>
      {/* The space is always there, so an error does not move what is below. */}
      <p id={`${id}-error`} role="alert" className="min-h-6 pt-1 text-sm font-semibold text-notice-danger-text">
        {error}
      </p>
    </fieldset>
  );
}
