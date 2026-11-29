import { z } from 'zod';
import {
  FLUTTERWAVE_ESCROW_CAPABILITIES_BASE,
  MOCK_ESCROW_CAPABILITIES,
  type EscrowCapabilities,
} from './capabilities';

export const escrowProviderModeSchema = z.enum(['sandbox', 'live']);
export type EscrowProviderMode = z.infer<typeof escrowProviderModeSchema>;

export const escrowProviderRegistrationSchema = z
  .object({
    key: z.string().min(1),
    enabled: z.boolean().default(false),
    mode: escrowProviderModeSchema.default('sandbox'),
    capabilities: z.custom<EscrowCapabilities>(),
    feeModelKey: z.string().default('default'),
    webhookPath: z.string().min(1),
    killSwitch: z.boolean().default(false),
    drainMode: z.boolean().default(false),
    strategy: z.enum(['mock', 'native', 'ledger_hold']).default('mock'),
  })
  .strict();

export type EscrowProviderRegistration = z.infer<typeof escrowProviderRegistrationSchema>;

export type EscrowRouterConfig = {
  defaultProviderKey: string;
  /** categorySlug → provider key */
  categoryOverrides: Record<string, string>;
  providers: EscrowProviderRegistration[];
};

/** Default router config — safe for browser bundles (no Node crypto). */
export const DEFAULT_ESCROW_ROUTER_CONFIG: EscrowRouterConfig = {
  defaultProviderKey: 'mock',
  categoryOverrides: {},
  providers: [
    {
      key: 'mock',
      enabled: true,
      mode: 'sandbox',
      capabilities: MOCK_ESCROW_CAPABILITIES,
      feeModelKey: 'default',
      webhookPath: '/mock-escrow',
      killSwitch: false,
      drainMode: false,
      strategy: 'mock',
    },
    {
      key: 'flutterwave',
      enabled: false,
      mode: 'sandbox',
      capabilities: FLUTTERWAVE_ESCROW_CAPABILITIES_BASE,
      feeModelKey: 'flutterwave',
      webhookPath: '/flutterwave',
      killSwitch: false,
      drainMode: false,
      strategy: 'ledger_hold',
    },
  ],
};
