'use client';

/**
 * The newsletter box (switch newsletter_enabled, off by default). Email, the consent line and Turnstile; the newsletter function
 * sends a confirmation link and nothing more until it is used. The address is never kept on the device or logged.
 */
import { useId, useState } from 'react';
import { useTurnstile } from '@askalert/ui';
import { webBrowserClient } from '../../lib/supabase-browser';
import { MailIcon } from './icons';

type State = 'idle' | 'busy' | 'sent' | 'bad_email' | 'captcha' | 'failed';
const SAID: Record<Exclude<State, 'idle' | 'busy'>, string> = {
  sent: 'Check your inbox. Tap the link in our email to confirm.',
  bad_email: 'That email address does not look right.',
  captcha: 'Please finish the check above and try again.',
  failed: 'That did not go through. Please try again in a minute.',
};

export function NewsletterForm({ source, label = 'Get AskAlert news', button = 'Subscribe', tone = 'dark' }: { source: 'footer' | 'app_launch'; label?: string; button?: string; tone?: 'dark' | 'light' }) {
  const id = useId();
  const [email, setEmail] = useState('');
  const [state, setState] = useState<State>('idle');
  const captcha = useTurnstile(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(clean)) return setState('bad_email');
    // Stays 'captcha' when the check was not finished and nothing was sent.
    let reply: { ok?: boolean; code?: string } = { ok: false, code: 'captcha' };
    await captcha.run(async (token) => {
      setState('busy');
      const client = webBrowserClient();
      if (!client) return { error: 'failed' };
      const { data, error } = await client.functions.invoke('newsletter', { body: { action: 'subscribe', email: clean, source, captcha_token: token } });
      reply = error ? { ok: false, code: 'failed' } : ((data ?? {}) as { ok?: boolean; code?: string });
      return { error: reply.ok ? null : reply.code ?? 'failed' };
    });
    if (reply.ok) {
      setEmail('');
      return setState('sent');
    }
    setState(reply.code === 'email_invalid' ? 'bad_email' : reply.code === 'captcha' ? 'captcha' : 'failed');
  }

  const dark = tone === 'dark';
  return (
    <form onSubmit={(e) => void submit(e)} className="w-full" noValidate>
      <label htmlFor={id} className={`text-sm font-bold ${dark ? 'text-surface' : 'text-foreground'}`}>{label}</label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <MailIcon size={18} className={`pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 ${dark ? 'text-surface/60' : 'text-muted-foreground'}`} />
          <input
            id={id}
            type="email"
            inputMode="email"
            autoComplete="email"
            maxLength={254}
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-describedby={`${id}-consent ${id}-said`}
            placeholder="you@example.com"
            className={`min-h-12 w-full rounded-full border pl-11 pr-4 text-[15px] outline-none transition focus-visible:ring-2 focus-visible:ring-orange-400 ${dark ? 'border-surface/20 bg-surface/[0.06] text-surface placeholder:text-surface/45' : 'border-border bg-card text-foreground placeholder:text-muted-foreground'}`}
          />
        </div>
        <button type="submit" disabled={state === 'busy'} className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-full bg-orange-500 px-6 text-[15px] font-extrabold text-navy-900 transition hover:bg-orange-400 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 focus-visible:ring-offset-navy-950">
          {state === 'busy' ? 'Sending…' : button}
        </button>
      </div>
      {captcha.widget}
      <p id={`${id}-consent`} className={`mt-2 text-[13px] ${dark ? 'text-surface/70' : 'text-muted-foreground'}`}>We email rarely. Unsubscribe in one tap.</p>
      <p id={`${id}-said`} role="status" aria-live="polite" className={`mt-1 min-h-5 text-[13px] font-semibold ${state === 'sent' ? (dark ? 'text-success' : 'text-foreground') : dark ? 'text-orange-400' : 'text-orange-text'}`}>
        {state in SAID ? SAID[state as keyof typeof SAID] : ''}
      </p>
    </form>
  );
}
