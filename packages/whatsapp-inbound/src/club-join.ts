/** Joining Ivy Club with a one-time code. The code is never stored or logged, and a reply never carries the group link itself. */

export const CLUB_CODE_STORED_AS = '[club join code]';
/** Where the sender puts the link, at the moment of sending. */
export const GROUP_LINK_PLACE = '[group link]';

export type ClubSide = 'import' | 'export';
export type ClubJoinResult = {
  outcome: 'joined' | 'already_processed' | 'not_found' | 'rate_limited' | 'club_off' | 'number_taken' | 'other_number' | 'error';
  side?: ClubSide;
  /** A group link is ready for this member. */
  link?: boolean;
};

/** "JOIN IVY CLUB IC-7K3M9QAB", in any case, with or without the words between. */
export function detectClubJoinCode(text: string | undefined): string | null {
  const match = /\bJOIN\b[\s:]*(?:(?:IVY\s+)?CLUB\b[\s:]*)?IC[\s-]?([A-Z0-9]{8})\b/i.exec(text ?? '');
  return match?.[1] ? match[1].toUpperCase() : null;
}

export function clubJoinReply(result: ClubJoinResult): { body: string; linkSide?: ClubSide } | null {
  switch (result.outcome) {
    case 'already_processed':
      return null;
    case 'joined': {
      const where = result.side === 'export' ? 'Ivy Club (Export)' : 'Ivy Club (Import)';
      if (!result.link || !result.side) return { body: `You have joined ${where}. Your group link will arrive soon.` };
      return {
        body: `You have joined ${where}. Your WhatsApp group: ${GROUP_LINK_PLACE}\n\nThe group is for club news. Do not share phone numbers, bank details or payment details there.`,
        linkSide: result.side,
      };
    }
    case 'number_taken':
      return { body: 'This WhatsApp number belongs to another AskAlert account, so it cannot join with that code.' };
    case 'other_number':
      return { body: 'Your AskAlert account uses a different WhatsApp number. Send the code from that number, or change your number under Account in the app.' };
    case 'rate_limited':
      return { body: 'Too many tries. Please wait an hour and get a new code on the club page.' };
    case 'club_off':
      return { body: 'Ivy Club is not open for this account.' };
    case 'error':
      return { body: 'That did not work. Please try again in a few minutes.' };
    default:
      return { body: 'That code has expired or was already used. Open the club page to get a new one.' };
  }
}
