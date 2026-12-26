import { paymentSections, type SectionData, type SectionName } from './payment-page';

export type SectionState<N extends SectionName> =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'missing' }
  | { status: 'ready'; data: SectionData<N> };

export type SectionStates = { [N in SectionName]: SectionState<N> };

export const loadingSections = (): SectionStates => ({
  summary: { status: 'loading' },
  money: { status: 'loading' },
  payouts: { status: 'loading' },
  refunds: { status: 'loading' },
  history: { status: 'loading' },
});

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;

/**
 * Loads one section of a payment page. A failure is logged with the function name, the time taken and
 * the error code only: never the payment, a name or an amount.
 */
export async function loadSection<N extends SectionName>(
  rpc: Rpc,
  name: N,
  paymentId: string,
  log: (line: string) => void = (line) => console.warn(line),
): Promise<SectionState<N>> {
  const fn = `admin_payment_${name}`;
  const started = Date.now();
  const failed = (code: string): SectionState<N> => {
    log(`${fn} failed after ${Date.now() - started} ms: ${code}`);
    return { status: 'failed' };
  };
  try {
    const { data, error } = await rpc(fn, { p_payment_id: paymentId });
    if (error) return failed(error.code || 'unknown');
    if (data === null) return { status: 'missing' };
    const parsed = paymentSections.find((s) => s.name === name)?.schema.safeParse(data);
    return parsed?.success ? { status: 'ready', data: parsed.data as SectionData<N> } : failed('bad_shape');
  } catch {
    return failed('network');
  }
}
