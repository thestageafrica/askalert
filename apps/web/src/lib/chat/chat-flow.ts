/** How the open chat behaves: pages of messages, scrolling, photos picked and messages on their way. No imports, so tools/verify can run it. */

/** Puts the newest page into what is already loaded. Older messages stay; if there is a hole between the two, only the new page counts. */
export function mergeNewest<T extends { seq: number }>(loaded: readonly T[], page: readonly T[]): { messages: T[]; gap: boolean } {
  const first = page[0];
  if (!first) return { messages: [...loaded], gap: false };
  const older = loaded.filter((m) => m.seq < first.seq);
  const overlaps = loaded.length === 0 || loaded.some((m) => m.seq >= first.seq);
  return overlaps ? { messages: [...older, ...page], gap: false } : { messages: [...page], gap: true };
}

export function addOlder<T extends { seq: number }>(loaded: readonly T[], page: readonly T[]): T[] {
  const first = loaded[0];
  return [...page.filter((m) => !first || m.seq < first.seq), ...loaded];
}

/** What a new last message does to the screen: follow it, leave it, or show "New messages". */
export function onNewMessages(input: { firstLoad: boolean; atBottom: boolean; lastIsMine: boolean }): 'jump' | 'follow' | 'pill' {
  if (input.firstLoad) return 'jump';
  return input.atBottom || input.lastIsMine ? 'follow' : 'pill';
}

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PICKED = 4;
const MAX_PICK_BYTES = 15 * 1024 * 1024;

/** Adds the photos that may be sent and says why another was left out. A photo is read and uploaded only when it is sent. */
export function pickPhotos<F extends { type: string; size: number }>(picked: readonly F[], files: readonly F[]): { photos: F[]; problem: string | null } {
  let problem: string | null = null;
  const photos = [...picked];
  for (const file of files) {
    if (!PHOTO_TYPES.includes(file.type)) problem = 'Use a JPEG, PNG or WebP photo.';
    else if (file.size > MAX_PICK_BYTES) problem = 'That photo is too large. Pick one under 15 MB.';
    else if (photos.length >= MAX_PICKED) problem = `You can send ${MAX_PICKED} photos at a time.`;
    else photos.push(file);
  }
  return { photos, problem };
}

export type Outgoing<F> = { id: string; text: string; photo: F | null; state: 'sending' | 'failed'; problem: string | null; upgrade: boolean };

/** One message for each photo, the words on the first; or one message with the words alone. */
export function toOutgoing<F>(text: string, photos: readonly F[], id: () => string): Outgoing<F>[] {
  const make = (words: string, photo: F | null): Outgoing<F> => ({ id: id(), text: words, photo, state: 'sending', problem: null, upgrade: false });
  if (photos.length === 0) return text ? [make(text, null)] : [];
  return photos.map((photo, index) => make(index === 0 ? text : '', photo));
}

export type ChatCost = { units: number; extra_cost_minor: number; affordable: boolean };

/** Whether what is in the message box may be sent. The server decides again when it arrives. */
export function sendBlocked(cost: { photo: ChatCost | null; text: ChatCost | null }, photos: number): boolean {
  return photos > 0 ? cost.photo?.affordable === false : cost.text?.affordable === false;
}

const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });

/** What the photos in the message box will use. */
export function mediaCostLine(cost: ChatCost, photos: number): string {
  if (!cost.affordable) return `A photo uses ${cost.units} of your messages and you do not have enough left.`;
  const uses = `This uses ${cost.units * photos} of your messages.`;
  if (cost.extra_cost_minor === 0) return uses;
  return `${uses} You are past your allowance, so ${photos === 1 ? 'it costs' : 'the first costs'} ${naira.format(cost.extra_cost_minor / 100)} from your credit.`;
}
