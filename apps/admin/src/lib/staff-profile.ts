/** My profile, my alerts and the small pictures of staff (migration 561). */
import { z } from 'zod';

export const staffSettingsSchema = z.object({
  name: z.string(), title: z.string(), phone: z.string(), photo: z.string().nullable(), security_sound: z.boolean(), security_volume: z.coerce.number(), security_repeat: z.boolean(), push_normal: z.boolean(), push_on: z.boolean(), sees_security: z.boolean(),
  devices: z.array(z.object({ id: z.string(), label: z.string(), created_at: z.string(), last_success_at: z.string().nullable(), endpoint_end: z.string() })),
});
export type StaffSettings = z.infer<typeof staffSettingsSchema>;
export const facesSchema = z.array(z.object({ id: z.string(), email: z.string().nullable(), name: z.string(), title: z.string(), photo: z.string().nullable() }));
export type StaffFace = z.infer<typeof facesSchema>[number];
export const staffDevicesSchema = z.array(z.object({ id: z.string(), browser: z.string(), os: z.string(), last_used_at: z.string(), signed_in: z.boolean(), current: z.boolean() }));
export type StaffDevice = z.infer<typeof staffDevicesSchema>[number];

const PROBLEMS: [string, string][] = [['name_invalid', 'Use 2 to 60 letters for your name.'], ['title_invalid', 'Use up to 60 letters for the job title.'], ['phone_invalid', 'That phone number is not right. Leave it empty if you like.'], ['permission_denied', 'Your role cannot do this.']];
export const profileProblem = (message: string): string => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'That did not save. Try again.';

/** Two letters for somebody with no photo. */
export function initialsOf(name: string): string {
  const words = name.replace(/@.*$/, '').split(/[\s._-]+/).filter(Boolean);
  return ((words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}` : words[0]?.slice(0, 2)) ?? '?').toUpperCase();
}
/** The same person always gets the same one of `count` colours. */
export function colourOf(seed: string, count: number): number {
  let sum = 0;
  for (const letter of seed) sum = (sum * 31 + letter.codePointAt(0)!) >>> 0;
  return sum % count;
}

/** The square to cut out of a picture: `zoom` 1 to 3, `x` and `y` from -1 (left, top) to 1. */
export function cropSquare(width: number, height: number, zoom: number, x: number, y: number): { left: number; top: number; side: number } {
  const side = Math.min(width, height) / Math.min(3, Math.max(1, zoom));
  const at = (room: number, where: number) => (room / 2) * (1 + Math.min(1, Math.max(-1, where)));
  return { left: at(width - side, x), top: at(height - side, y), side };
}
