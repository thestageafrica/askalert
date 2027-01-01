import { z } from 'zod';

const schema = z.object({ ok: z.literal(true), line: z.string() });
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** The sentence for a cancellation made now. The amounts are the ones the refund itself would use. */
export async function fetchCancelLine(client: unknown, bookingId: string): Promise<string> {
  const { data, error } = await (client as Rpc).rpc('booking_cancel_preview', { p_booking_id: bookingId });
  const parsed = error ? null : schema.safeParse(data);
  return parsed?.success ? parsed.data.line : 'We could not work out the refund. Cancelling close to the visit can cost a late cancellation charge.';
}
