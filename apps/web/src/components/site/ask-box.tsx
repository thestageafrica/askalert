'use client';

/**
 * The hero ask box. What the visitor types goes into a wa.me link and nowhere else: it is not sent to any server, not stored,
 * and not logged. Empty, it sends the default message staff set in Admin. One line, at most 300 characters.
 */
import { useEffect, useId, useState } from 'react';
import { askText, whatsappDigits, whatsappLink, type Website } from '../../lib/website';
import { WhatsAppIcon } from './icons';
import { useReducedMotion } from './motion';

export const ASK_EXAMPLES = ['AC repair in Lekki', '2-bedroom shortlet, Fri to Sun', 'Caterer for 80 guests', 'Tailor for aso-ebi'] as const;

/** Types each example, waits, deletes it, moves to the next. Still: the first example. */
function useTypingPlaceholder(paused: boolean): string {
  const reduce = useReducedMotion();
  const [text, setText] = useState<string>(ASK_EXAMPLES[0]);
  useEffect(() => {
    if (reduce || paused) {
      setText(ASK_EXAMPLES[0]);
      return undefined;
    }
    let item = 0;
    let shown = 0;
    let deleting = false;
    let timer = 0;
    const tick = () => {
      const word = ASK_EXAMPLES[item] ?? '';
      if (!deleting && shown < word.length) shown += 1;
      else if (!deleting) deleting = true;
      else if (shown > 0) shown -= 1;
      else {
        deleting = false;
        item = (item + 1) % ASK_EXAMPLES.length;
      }
      setText(word.slice(0, shown));
      const full = !deleting && shown === word.length;
      timer = window.setTimeout(tick, full ? 1700 : deleting ? 28 : 62);
    };
    setText('');
    timer = window.setTimeout(tick, 900);
    return () => window.clearTimeout(timer);
  }, [reduce, paused]);
  return text;
}

export function AskBox({ site }: { site: Website | null | undefined }) {
  const id = useId();
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const placeholder = useTypingPlaceholder(focused || value.length > 0);
  const digits = whatsappDigits(site);
  const fallback = site?.hero_message ?? 'Hi AskAlert, I need help.';

  function open(event: React.FormEvent) {
    event.preventDefault();
    const href = whatsappLink(digits, askText(value, fallback));
    window.open(href, href.startsWith('https://') ? '_blank' : '_self', 'noopener,noreferrer');
  }

  return (
    <form onSubmit={open} className="w-full max-w-xl" role="search" aria-label="Ask AskAlert on WhatsApp">
      <label htmlFor={id} className="mb-2.5 block text-sm font-bold text-surface/90">What do you need done?</label>
      <div className="group relative flex flex-col gap-2 rounded-[1.6rem] border border-surface/15 bg-surface/[0.07] p-2 shadow-[0_24px_60px_-28px_rgba(0,0,0,0.8)] backdrop-blur-xl transition focus-within:border-orange-400/70 focus-within:bg-surface/[0.1] sm:flex-row sm:items-center sm:rounded-full">
        <div className="relative min-w-0 flex-1">
          <input
            id={id}
            type="text"
            inputMode="text"
            enterKeyHint="send"
            autoComplete="off"
            maxLength={300}
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/[\r\n]+/g, ' '))}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            aria-describedby={`${id}-note`}
            className="peer min-h-14 w-full rounded-full bg-transparent px-5 text-base font-medium text-surface outline-none placeholder:text-transparent"
            placeholder={ASK_EXAMPLES[0]}
          />
          {value ? null : (
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-5 flex items-center truncate pr-4 text-base text-surface/55">
              {placeholder}
              <span className="site-caret ml-0.5 inline-block h-5 w-px bg-orange-400" />
            </span>
          )}
        </div>
        <button type="submit" className="inline-flex min-h-14 shrink-0 items-center justify-center gap-2.5 rounded-full bg-gradient-to-r from-orange-500 to-orange-400 px-6 text-base font-extrabold text-navy-900 shadow-[0_14px_34px_-12px_var(--glow-orange-strong)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface focus-visible:ring-offset-2 focus-visible:ring-offset-navy-950 active:scale-[0.98]">
          <WhatsAppIcon size={22} />
          Ask on WhatsApp
        </button>
      </div>
      <p id={`${id}-note`} className="sr-only">Opens WhatsApp with your words. Nothing is saved on this page.</p>
    </form>
  );
}
