/** How a person's WhatsApp account is named to staff: the last four digits, or that it is a username account. Never the ID or username. */
export const USERNAME_ACCOUNT = 'user';
export const whatsappAccount = (last4: string): string => (last4 === USERNAME_ACCOUNT ? 'WhatsApp: username account' : `WhatsApp: number ••• ${last4}`);
