/** Optional Anthropic client for messy WhatsApp free-text (Prompt 53). */

export type ClaudeFreeTextClient = {
  completeJson: (input: {
    system: string;
    user: string;
  }) => Promise<Record<string, unknown> | null>;
};

export function createClaudeFreeTextClient(
  apiKey: string | undefined,
): ClaudeFreeTextClient | null {
  if (!apiKey?.trim()) {
    return null;
  }
  const key = apiKey.trim();
  const model = Deno.env.get('AGENT_ROUTINE_MODEL') ?? 'claude-haiku-4-5-20251001';

  return {
    async completeJson(input) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 512,
          system: input.system,
          messages: [{ role: 'user', content: input.user }],
        }),
      });
      if (!response.ok) {
        return null;
      }
      const body = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = body.content?.find((part) => part.type === 'text')?.text ?? '';
      const match = text.match(/\{[\s\S]*\}/);
      if (!match) {
        return null;
      }
      try {
        return JSON.parse(match[0]) as Record<string, unknown>;
      } catch {
        return null;
      }
    },
  };
}
