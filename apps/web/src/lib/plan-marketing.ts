/** Fixed wording around the plans. Plan names, prices and allowances are never written here: they come from the live catalogue. */

export const chatExplainer = {
  inApp: {
    title: 'In-app chat',
    body: 'Message inside AskAlert. Your number stays private. Good for short back-and-forth.',
  },
  whatsapp: {
    title: 'Chat with vendors on WhatsApp',
    body: 'Anyone can message AskAlert on WhatsApp to start a request. Some plans also let you chat with vendors on WhatsApp; each plan says whether it includes this.',
  },
} as const;

export const plansFaqItems = [
  {
    id: 'whatsapp-extra',
    title: 'Why is chat with vendors on WhatsApp not on every plan?',
    content:
      'You can always message AskAlert on WhatsApp to start a request. Passing chat between you and vendors on WhatsApp costs AskAlert money to send, so only the plans that include it cover that cost. In-app chat is on every plan.',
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
    title: 'How is the vendor paid?',
    content:
      'You pay AskAlert once through our payment partner, Flutterwave. The job price, the processing fee and VAT are on your invoice before you pay. AskAlert then pays the vendor. AskAlert is not a bank.',
  },
] as const;
