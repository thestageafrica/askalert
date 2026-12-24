import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AccountMenuView, menuKeyAction, once, type AccountMenuViewProps } from './account-menu';

const base: AccountMenuViewProps = {
  state: 'signed-in', name: 'Test Person', mode: 'buyer', businessName: null, isVendor: false, photoUrl: null, onSignOut: () => {},
};
const render = (over: Partial<AccountMenuViewProps>) => renderToStaticMarkup(<AccountMenuView {...base} {...over} />);

describe('account menu on the public header', () => {
  it('signed out shows Sign in', () => {
    expect(render({ state: 'signed-out' })).toContain('Sign in');
  });

  it('while the session is unknown, shows a placeholder and never Sign in', () => {
    const html = render({ state: 'loading' });
    expect(html).toContain('data-testid="account-placeholder"');
    expect(html).toContain('size-11');
    expect(html).not.toContain('Sign in');
  });

  it('signed in shows a labelled initials button and the menu items', () => {
    const html = render({ defaultOpen: true });
    expect(html).toContain('aria-label="Account menu"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('>TP<');
    for (const text of ['Test Person', 'Buyer', 'Open AskAlert', 'Profile and settings', 'Sign out']) expect(html).toContain(text);
    expect(html).not.toContain('Sign in');
    expect(html).not.toContain('<img');
  });

  it('hides the vendor dashboard from buyers', () => {
    expect(render({ defaultOpen: true })).not.toContain('Vendor dashboard');
    const vendor = render({ defaultOpen: true, isVendor: true, mode: 'vendor', businessName: 'Test Events' });
    for (const text of ['Vendor dashboard', 'Vendor', 'Test Events']) expect(vendor).toContain(text);
    // next/link drops the trailing slash outside a build.
    expect(vendor).toMatch(/href="\/vendor\/account\/?"/);
  });

  it('calls sign-out once however often it is pressed', () => {
    const signOut = vi.fn(() => new Promise<void>(() => {}));
    const press = once(signOut);
    press();
    press();
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('keyboard: arrows move and wrap, Home and End jump, Escape returns focus, Tab leaves', () => {
    expect(menuKeyAction('ArrowDown', 0, 3)).toEqual({ focus: 1 });
    expect(menuKeyAction('ArrowDown', 2, 3)).toEqual({ focus: 0 });
    expect(menuKeyAction('ArrowUp', 0, 3)).toEqual({ focus: 2 });
    expect(menuKeyAction('Home', 2, 3)).toEqual({ focus: 0 });
    expect(menuKeyAction('End', 0, 3)).toEqual({ focus: 2 });
    expect(menuKeyAction('Escape', 1, 3)).toEqual({ close: 'restore' });
    expect(menuKeyAction('Tab', 1, 3)).toEqual({ close: 'leave' });
  });
});
