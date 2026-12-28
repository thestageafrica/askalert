/** Fixed wording around the plans. Plan names, prices and allowances are never written here: they come from the live catalogue. */

export const chatExplainer = {
  inApp: {
    title: 'In-app chat',
    body: 'Message inside AskAlert. Your number stays private. Good for short back-and-forth.',
  },
  whatsapp: {
    title: 'WhatsApp chat',
    body: 'Messages and alerts on WhatsApp so you can reply from the app you already use. Each plan says whether it includes this.',
  },
} as const;

export const plansFaqItems = [
  {
    id: 'whatsapp-extra',
    title: 'Why is WhatsApp chat not on every plan?',
    content:
      'WhatsApp messages cost AskAlert money to send. The plans that include WhatsApp chat cover that cost. In-app chat is on every plan.',
  },
  {
    id: 'limit',
    title: 'What happens when I reach my limit?',
    content:
      'Extra use is paid from your credit. If you do not have enough credit, we pause that action and tell you. You can add credit, choose a higher plan, or wait for the next month.',
  },
  {
    id: 'extra',
    title: 'Can I buy extra?',
    content:
      'Yes. You can choose a plan with a higher monthly allowance, or add credit when you need a little more.',
  },
  {
    id: 'hold-plans',
    title: 'When is the vendor paid in full?',
    content:
      'You pay once through our payment partner. You choose how much goes to the vendor now, and how much is paid after you confirm the job is complete. AskAlert is not a bank and does not keep customer funds.',
  },
] as const;
