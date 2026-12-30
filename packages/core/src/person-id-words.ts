/** Every word about the user ID and the club membership ID. An ID is not a secret and not a login: nothing may use it to let someone in or to prove who they are. */
export const PERSON_ID_WORDS = {
  userTitle: 'Your user ID',
  userHint: 'Quote this ID if you contact support.',
  clubTitle: 'Your membership ID',
  clubHint: 'Quote this ID if you ask us about an Ivy Club order.',
  /** On the small chips. */
  chipUser: 'ID',
  chipClub: 'Club ID',
  copy: 'Copy',
  copied: 'Copied',
  notSecret: 'It is not a password and nobody can sign in with it.',
  staffUser: 'User ID',
  staffClub: 'Membership ID',
  staffOld: 'Old code',
  staffFind: 'Find by ID',
  staffFindHint: 'User ID, membership ID, or a request, booking or payment reference',
  staffNotFound: 'Nothing has this ID. Check the letters and try again.',
  /** For staff: said next to the box, because a caller can read out an ID they saw somewhere. */
  staffWarning: 'An ID does not prove who is calling. Check the person in the usual way.',
} as const;

/** "1 person", "2 people". */
export const peopleCount = (n: number): string => (n === 1 ? '1 person' : `${n.toLocaleString('en-NG')} people`);
