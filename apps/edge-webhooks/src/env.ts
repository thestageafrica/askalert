export type EdgeWebhookEnv = {
  WHATSAPP_VERIFY_TOKEN: string;
  WHATSAPP_APP_SECRET: string;
  PAYSTACK_SECRET: string;
  /** Flutterwave dashboard secret hash for the `verif-hash` header. */
  FLW_SECRET_HASH: string;
  WEBHOOK_SHARED_SECRET: string;
  SUPABASE_FUNCTION_URL: string;
  /** Optional — helps Supabase Functions gateway accept the forward. */
  SUPABASE_ANON_KEY?: string;
  SERVICE_NAME?: string;
};

export function requireSecret(value: string | undefined, name: string): string {
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required secret: ${name}`);
  }
  return value;
}
