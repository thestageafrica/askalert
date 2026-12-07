/**
 * Scenario 86 — hub_mode_conversations (Prompt 106B)
 *
 * Verifies:
 *   A. Dual-role user: hub_list_conversations('buyer') shows only buyer-side rows;
 *      hub_list_conversations('vendor') shows only vendor-side rows.
 *   B. New message on vendor side increments vendor unread by 1, buyer unread stays 0.
 *   C. hub_mark_read clears only the targeted mode's unread count.
 *   D. Self-conversation creation is blocked (conversation_ensure_buyer_vendor raises).
 */

export const name = '86-hub-mode-conversations-p106b';
export const description =
  'hub_list_conversations, hub_unread_total, hub_mark_read, self-conversation guard';

export async function run(sql) {
  // ── Seed: two users, one of whom is dual-role ─────────────────────────────
  // user_a: buyer (and also a vendor)
  // user_b: pure buyer
  // vendor profile owned by user_a
  await sql`
    INSERT INTO auth.users (id, email) VALUES
      ('aa000000-0000-0000-0000-000000000001', 'vendor_a@test.local'),
      ('bb000000-0000-0000-0000-000000000002', 'buyer_b@test.local')
    ON CONFLICT DO NOTHING
  `;

  await sql`
    INSERT INTO public.profiles (id, alias) VALUES
      ('aa000000-0000-0000-0000-000000000001', 'VendorA'),
      ('bb000000-0000-0000-0000-000000000002', 'BuyerB')
    ON CONFLICT DO NOTHING
  `;

  await sql`
    INSERT INTO public.vendor_profiles (id, user_id, business_name, status) VALUES
      ('vp000000-0000-0000-0000-00000000000a', 'aa000000-0000-0000-0000-000000000001', 'VendorA Biz', 'active')
    ON CONFLICT DO NOTHING
  `;

  // buyer_b makes a service request
  await sql`
    INSERT INTO public.service_requests (id, buyer_user_id, category_slug, status) VALUES
      ('sr000000-0000-0000-0000-000000000001', 'bb000000-0000-0000-0000-000000000002', 'cleaning', 'searching')
    ON CONFLICT DO NOTHING
  `;

  // Create a conversation between buyer_b and vendor_a
  await sql`
    INSERT INTO public.conversations (id, kind, status, request_id) VALUES
      ('cv000000-0000-0000-0000-000000000001', 'quote', 'active', 'sr000000-0000-0000-0000-000000000001')
    ON CONFLICT DO NOTHING
  `;

  await sql`
    INSERT INTO public.conversation_participants (conversation_id, role, user_id, vendor_profile_id) VALUES
      ('cv000000-0000-0000-0000-000000000001', 'buyer', 'bb000000-0000-0000-0000-000000000002', NULL),
      ('cv000000-0000-0000-0000-000000000001', 'vendor', 'aa000000-0000-0000-0000-000000000001', 'vp000000-0000-0000-0000-00000000000a')
    ON CONFLICT DO NOTHING
  `;

  // Add a message from buyer_b so vendor_a has unread
  await sql`
    INSERT INTO public.hub_messages (id, conversation_id, sender_role, sender_user_id, body, seq) VALUES
      ('hm000000-0000-0000-0000-000000000001', 'cv000000-0000-0000-0000-000000000001', 'buyer', 'bb000000-0000-0000-0000-000000000002', 'Hello vendor', 1)
    ON CONFLICT DO NOTHING
  `;

  // ── A: Dual-role list separation ──────────────────────────────────────────
  // Set auth context to vendor_a (user aa…01)
  await sql`SELECT set_config('request.jwt.claims', '{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}', true)`;

  const vendorRows = await sql`SELECT * FROM hub_list_conversations('vendor')`;
  if (vendorRows.length === 0) {
    throw new Error('A: vendor list should return at least 1 row for vendor_a');
  }
  if (vendorRows.some((r) => r.my_role !== 'vendor')) {
    throw new Error('A: vendor list must only return rows with my_role=vendor');
  }

  const buyerRowsA = await sql`SELECT * FROM hub_list_conversations('buyer')`;
  if (buyerRowsA.some((r) => r.my_role !== 'buyer')) {
    throw new Error('A: buyer list must only return rows with my_role=buyer for user_a');
  }
  // vendor_a has no buyer-side participant rows, so buyer list must be empty
  if (buyerRowsA.length !== 0) {
    throw new Error('A: vendor_a has no buyer participant rows; buyer list must be empty');
  }

  // ── B: Unread isolation ───────────────────────────────────────────────────
  const vendorUnread = await sql`SELECT hub_unread_total('vendor') AS n`;
  if (Number(vendorUnread[0].n) < 1) {
    throw new Error('B: vendor unread total should be >= 1 after buyer message');
  }

  const buyerUnreadA = await sql`SELECT hub_unread_total('buyer') AS n`;
  if (Number(buyerUnreadA[0].n) !== 0) {
    throw new Error('B: buyer unread total for vendor_a should be 0 (they are vendor here)');
  }

  // ── C: hub_mark_read clears vendor unread only ────────────────────────────
  await sql`SELECT hub_mark_read('cv000000-0000-0000-0000-000000000001', 'vendor')`;

  const vendorUnreadAfter = await sql`SELECT hub_unread_total('vendor') AS n`;
  if (Number(vendorUnreadAfter[0].n) !== 0) {
    throw new Error('C: vendor unread should be 0 after hub_mark_read');
  }

  // Switch to buyer_b context and verify their buyer unread is counted correctly
  await sql`SELECT set_config('request.jwt.claims', '{"sub":"bb000000-0000-0000-0000-000000000002","role":"authenticated"}', true)`;

  const buyerBRows = await sql`SELECT * FROM hub_list_conversations('buyer')`;
  if (buyerBRows.length === 0) {
    throw new Error('C: buyer_b should see 1 conversation in buyer list');
  }

  // ── D: Self-conversation blocked ──────────────────────────────────────────
  // vendor_a trying to create a conversation with their own buyer request
  await sql`SELECT set_config('request.jwt.claims', '{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}', true)`;

  // Create a request owned by vendor_a (as a buyer)
  await sql`
    INSERT INTO public.service_requests (id, buyer_user_id, category_slug, status) VALUES
      ('sr000000-0000-0000-0000-000000000002', 'aa000000-0000-0000-0000-000000000001', 'cleaning', 'searching')
    ON CONFLICT DO NOTHING
  `;

  let selfBlocked = false;
  try {
    await sql`SELECT conversation_ensure_buyer_vendor('sr000000-0000-0000-0000-000000000002', 'vp000000-0000-0000-0000-00000000000a')`;
  } catch (err) {
    if (/self_conversation_blocked/i.test(String(err))) {
      selfBlocked = true;
    } else {
      throw err;
    }
  }
  if (!selfBlocked) {
    throw new Error('D: self-conversation creation should raise self_conversation_blocked');
  }

  return { passed: true };
}
