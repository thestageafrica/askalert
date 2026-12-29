import { allowlistKeys, parseAllowlist } from './whatsapp-bundle.js';

/** What numbers and WhatsApp user IDs are hashed with. */
export const phoneHashSecret = (): string =>
  Deno.env.get('PHONE_HASH_SECRET') ?? Deno.env.get('WHATSAPP_APP_SECRET') ?? 'dev-phone-hash';

/** WHATSAPP_ALLOWLIST with user ID entries turned into the keys their accounts are known by. */
export const pilotAllowlist = (): Promise<string[]> => allowlistKeys(parseAllowlist(Deno.env.get('WHATSAPP_ALLOWLIST')), phoneHashSecret());
