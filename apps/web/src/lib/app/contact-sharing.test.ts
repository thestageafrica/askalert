import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { BOOKED_SHARING_LABEL, contactLabel, fetchContactSharing } from './contact-sharing';

const rpc = vi.fn();
vi.mock('../auth/supabase-auth', () => ({ authClient: () => ({ rpc }) }));

describe('booking-aware chat labels', () => {
  it('keeps the private wording until the booking is open', () => {
    expect(contactLabel(false, 'Private until booking')).toBe('Private until booking');
    expect(contactLabel(true, 'Private until booking')).toBe('Booked. Address and phone number can now be shared in this chat.');
  });

  it('reads anything but a clear yes as private', async () => {
    rpc.mockResolvedValueOnce({ data: { open: true }, error: null });
    await expect(fetchContactSharing('c1')).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('conversation_contact_sharing', { p_conversation_id: 'c1' });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'forbidden' } });
    await expect(fetchContactSharing('c1')).resolves.toBe(false);
  });

  it('is used by both chat headers', () => {
    expect(BOOKED_SHARING_LABEL.length).toBeGreaterThan(0);
    for (const file of ['../../components/app/chat-view.tsx', '../../components/vendor/vendor-chat-view.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).toContain('useContactSharing(');
      expect(source).toContain('contactLabel(');
    }
  });
});
