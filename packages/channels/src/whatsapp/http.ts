import { mapWhatsAppError, type WhatsAppMappedError } from './errors';

export type GraphHttpResult =
  | {
      ok: true;
      status: number;
      wamid?: string;
      body: unknown;
    }
  | {
      ok: false;
      status: number;
      error: WhatsAppMappedError;
      ambiguousTimeout: boolean;
      body: unknown;
    };

export type GraphClientOptions = {
  accessToken: string;
  graphVersion: string;
  phoneNumberId: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * POST messages (or mark-as-read) to Graph.
 * Retries only 429 / 5xx / network — never on ambiguous timeout after bytes may have been sent.
 */
export async function postWhatsAppGraph(
  options: GraphClientOptions,
  payload: Record<string, unknown>,
): Promise<GraphHttpResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxRetries = options.maxRetries ?? 3;
  const url = `https://graph.facebook.com/${options.graphVersion}/${options.phoneNumberId}/messages`;

  let attempt = 0;
  while (attempt <= maxRetries) {
    attempt += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const body = await response.json().catch(() => null);

      if (response.ok) {
        const messages = (body as { messages?: Array<{ id?: string }> } | null)?.messages;
        return {
          ok: true,
          status: response.status,
          wamid: messages?.[0]?.id,
          body,
        };
      }

      const errObj = (body as { error?: { code?: number; title?: string; message?: string } } | null)
        ?.error;
      const mapped = mapWhatsAppError(errObj?.code, errObj?.title ?? errObj?.message);

      if (isRetryableStatus(response.status) && mapped.retry !== false && attempt <= maxRetries) {
        await sleep(250 * 2 ** (attempt - 1));
        continue;
      }

      return {
        ok: false,
        status: response.status,
        error: mapped,
        ambiguousTimeout: false,
        body,
      };
    } catch (err) {
      clearTimeout(timer);
      const aborted =
        err instanceof Error && (err.name === 'AbortError' || err.message.includes('abort'));
      // At-most-once: do not retry after timeout — message may already be accepted.
      if (aborted) {
        return {
          ok: false,
          status: 0,
          error: mapWhatsAppError(null, 'timeout'),
          ambiguousTimeout: true,
          body: null,
        };
      }
      if (attempt <= maxRetries) {
        await sleep(250 * 2 ** (attempt - 1));
        continue;
      }
      return {
        ok: false,
        status: 0,
        error: mapWhatsAppError(null, 'network_error'),
        ambiguousTimeout: false,
        body: null,
      };
    }
  }

  return {
    ok: false,
    status: 0,
    error: mapWhatsAppError(null, 'exhausted_retries'),
    ambiguousTimeout: false,
    body: null,
  };
}

export async function getPhoneNumberHealth(
  options: Omit<GraphClientOptions, 'timeoutMs' | 'maxRetries'> & { wabaId?: string },
): Promise<{ ok: boolean; qualityRating?: string; messagingLimitTier?: string; raw?: unknown }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `https://graph.facebook.com/${options.graphVersion}/${options.phoneNumberId}?fields=display_phone_number,quality_rating,messaging_limit_tier`;
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${options.accessToken}` },
  });
  const raw = await response.json().catch(() => null);
  if (!response.ok) {
    return { ok: false, raw };
  }
  const data = raw as {
    quality_rating?: string;
    messaging_limit_tier?: string;
  };
  return {
    ok: true,
    qualityRating: data.quality_rating,
    messagingLimitTier: data.messaging_limit_tier,
    raw,
  };
}
