import { describe, expect, it } from 'vitest';
import { adminAccess } from './admin-access';

const passed = { ready: true, configured: true, user: true, role: true, mfaChecked: true, mfaRequired: true, mfaVerified: true };

describe('opening the admin app', () => {
  it('waits while the second step is being checked, so no page asks the database too early', () => {
    // The state right after the password: the person and role are known, two-factor is not.
    expect(adminAccess({ ...passed, mfaChecked: false, mfaRequired: false, mfaVerified: false })).toBe('wait');
  });
  it('opens after the check, and only then', () => {
    expect(adminAccess(passed)).toBe('open');
    expect(adminAccess({ ...passed, mfaVerified: false })).toBe('second_step');
    expect(adminAccess({ ...passed, user: false, role: false, mfaChecked: false })).toBe('sign_in');
    expect(adminAccess({ ...passed, role: false })).toBe('sign_in');
    expect(adminAccess({ ...passed, ready: false })).toBe('wait');
    expect(adminAccess({ ...passed, configured: false, user: false, role: false, mfaChecked: false })).toBe('open');
  });
});
