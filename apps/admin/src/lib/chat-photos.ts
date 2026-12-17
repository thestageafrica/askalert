/** Photos sent in buyer and vendor chats, as the admin functions return them. */
import { z } from 'zod';

export const photoSchema = z.object({
  id: z.string(),
  status: z.enum(['scanning', 'clean', 'rejected', 'not_scanned']),
  path: z.string().nullable().default(null),
});
export type ChatPhoto = z.infer<typeof photoSchema>;
export const photosSchema = z.array(photoSchema).nullish().transform((v) => v ?? []);

/** A message that is only a photo carries this placeholder text. */
export const PHOTO_ONLY_TEXT = 'Photo';
export const showsText = (body: string | null | undefined, photos: ChatPhoto[]): boolean =>
  Boolean(body) && !(photos.length > 0 && body?.trim() === PHOTO_ONLY_TEXT);
