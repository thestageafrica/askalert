import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import CheckEmailPage from './page';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {} }) }));
vi.mock('../../../lib/auth/auth-provider', () => ({ useAuth: () => ({ resendAuthEmail: async () => ({ error: null }) }) }));

vi.mock('../../../components/auth/auth-shell', () => ({
  AuthShell: ({ title, subtitle, children, footer }: { title: string; subtitle: string; children: unknown; footer?: unknown }) => (
    <div>{title} {subtitle}{children as string}{footer as string}</div>
  ),
}));

describe('check-email opened directly', () => {
  it('is neutral, offers Sign in and no resend', () => {
    const html = renderToStaticMarkup(<CheckEmailPage />);
    expect(html).toContain('Check your email for the confirmation link');
    expect(html).toContain('href="/auth/sign-in/"');
    expect(html).not.toContain('Resend');
  });
});
