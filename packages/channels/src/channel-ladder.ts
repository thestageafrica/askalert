export const HUB_CHANNEL_LADDER = ['in_app', 'whatsapp', 'push', 'email'] as const;

export type HubChannel = (typeof HUB_CHANNEL_LADDER)[number];

export type ChannelPresence = {
  in_app_recent_minutes?: number | null;
  whatsapp_window_open?: boolean;
};

export type PickOutboundChannelInput = {
  preference?: HubChannel | null;
  presence?: ChannelPresence;
  quiet_hours?: boolean;
  budget_blocked?: boolean;
};

/** Fixed fallback ladder for outbound hub delivery (Prompt 84). */
export function pickOutboundChannel(input: PickOutboundChannelInput = {}): HubChannel {
  const preference = input.preference ?? 'in_app';
  const presence = input.presence ?? {};
  const start = Math.max(HUB_CHANNEL_LADDER.indexOf(preference), 0);
  const candidates: HubChannel[] = [
    ...HUB_CHANNEL_LADDER.slice(start),
    ...HUB_CHANNEL_LADDER.slice(0, start),
  ];

  for (const channel of candidates) {
    if (channel === 'whatsapp' && presence.whatsapp_window_open === false) {
      continue;
    }
    if (
      channel === 'in_app' &&
      presence.in_app_recent_minutes != null &&
      presence.in_app_recent_minutes > 24 * 60
    ) {
      continue;
    }
    if (input.quiet_hours && (channel === 'push' || channel === 'whatsapp')) {
      continue;
    }
    if (input.budget_blocked && channel === 'whatsapp') {
      continue;
    }
    return channel;
  }
  return 'email';
}

export type AmbiguityOption = {
  request_id: string;
  label: string;
};

export function buildAmbiguityPrompt(options: AmbiguityOption[]): string {
  if (options.length === 0) {
    return 'Which request is this about?';
  }
  const lines = options.map((opt, index) => `${index + 1}. ${opt.label}`);
  return ['Which request is this about?', ...lines].join('\n');
}