/** The words of the "In Meta, not used by the code" section of the WhatsApp templates page. */
export const UNUSED_LIVE = {
  title: 'In Meta, not used by the code',
  fromSync: 'From the last Sync now.',
  fromList: 'From the list copied from WhatsApp Manager on 29 December 2026. Press Sync now to read Meta itself.',
  never: 'AskAlert never sends these. They stay in Meta until someone deletes them there.',
  notRead: 'Not read from Meta yet.',
  readAt: (iso: string) => `Read from Meta ${new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}.`,
} as const;
