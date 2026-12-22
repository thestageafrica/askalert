import { describe, expect, it } from 'vitest';
import { greetingNameFor } from '../../../../supabase/functions/_shared/recipient-name';

describe('greetingNameFor', () => {
  it('greets a vendor by the business name only, never the profile name', () => {
    expect(greetingNameFor({ role: 'vendor', first_name: 'Qwerty', business_name: 'Fakecool Services' })).toBe('Fakecool Services');
    expect(greetingNameFor({ role: 'vendor', first_name: 'Qwerty', business_name: null })).toBeNull();
    expect(greetingNameFor({ role: 'vendor', first_name: 'Qwerty' })).toBeNull();
  });
  it('gives no name for an unusable business name, and cuts a long one to 40', () => {
    for (const bad of ['', '   ', 'Call 08012345678', 'a@b.test', 'see https://x.test', 'Fake {name}', 'www.fake.test']) {
      expect(greetingNameFor({ role: 'vendor', business_name: bad }), bad).toBeNull();
    }
    expect((greetingNameFor({ role: 'vendor', business_name: 'F'.repeat(90) }) ?? '').length).toBeLessThanOrEqual(40);
  });
  it('greets a buyer by their own first name, and gives no name when there is none', () => {
    expect(greetingNameFor({ role: 'buyer', first_name: 'Qwerty', business_name: 'Fakecool Services' })).toBe('Qwerty');
    expect(greetingNameFor({ role: 'buyer', first_name: '  ' })).toBeNull();
  });
});
