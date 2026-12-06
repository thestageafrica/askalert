import type { ChatThread } from './types';

/** Offline / demo-only seed. Not imported by production routes when Supabase is on. */
export const DEMO_CHAT_SEED: ChatThread = {
  id: 'chat_shortlet_01',
  requestId: 'req_shortlet_01',
  vendorAlias: 'Lagos Nest',
  missionTag: 'Shortlet · Lagos Island',
  agentInControl: true,
  unreadCount: 1,
  messages: [
    {
      id: 'm1',
      from: 'agent',
      text: 'I asked three verified hosts for your Fri–Sun stay.',
      at: '09:12',
      deliveredAt: '09:12',
      readAt: '09:12',
    },
    {
      id: 'm2',
      from: 'vendor',
      text: 'Hi — we can host those dates. Wi‑Fi and parking included.',
      at: '09:18',
      deliveredAt: '09:18',
    },
  ],
};
