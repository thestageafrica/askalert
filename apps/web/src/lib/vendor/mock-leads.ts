/**
 * Legacy seed module retained only for mock-guard prove fixtures.
 * Production vendor paths must not import this (Prompt 98).
 * Local demo fixtures live in vendor-demo-mode.ts and load only when Supabase is OFF.
 */
import type { VendorLead } from './types';

export const SEED_VENDOR_LEADS: VendorLead[] = [];
