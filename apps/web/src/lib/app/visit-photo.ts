/**
 * The visit photo of who is coming. The server decides when it is needed, who may see it and what
 * happens next; this file reads that, checks the photo on the device, and runs the buttons.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';
import { toLuma } from '../vendor/live-face';

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

const checkSchema = z.object({
  id: z.string(),
  status: z.enum(['pending', 'scanning', 'awaiting_review', 'not_scanned', 'sent', 'buyer_confirmed', 'buyer_rejected', 'expired']),
  visitor_first_name: z.string(),
  is_owner: z.boolean(),
  captured_at: z.string().nullable(),
  visit_at: z.string().nullable(),
  deleted: z.boolean(),
  matched: z.boolean(),
});

const stateSchema = z.object({
  required: z.boolean(),
  role: z.enum(['buyer', 'vendor', 'admin']),
  visit_at: z.string().nullable(),
  open: z.boolean(),
  opens_at: z.string().nullable(),
  satisfied: z.boolean(),
  /** A photo is sent but the buyer cannot see it yet. */
  waiting: z.enum(['scanning', 'awaiting_review', 'not_scanned']).nullable().default(null),
  captures_left: z.number().int(),
  late: z.boolean(),
  company: z.string().nullable(),
  booking_ref: z.string(),
  check: checkSchema.nullable(),
});

export type VisitPhotoState = z.infer<typeof stateSchema>;

/** Plain words for a photo that is held back. Waiting is not an error. */
export const WAITING_LABEL: Record<NonNullable<VisitPhotoState['waiting']>, string> = {
  scanning: 'Scanning',
  awaiting_review: 'Waiting for AskAlert to approve',
  not_scanned: 'Not scanned. A person will check it.',
};

/** Null when it cannot be read; the booking screen then shows nothing about photos. */
export async function fetchVisitPhoto(client: AskAlertSupabase, bookingId: string): Promise<VisitPhotoState | null> {
  const { data, error } = await remote(client).rpc('get_visit_check', { p_booking_id: bookingId });
  if (error) return null;
  const parsed = stateSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

/** A link that stops working after a few minutes. */
export async function fetchVisitPhotoUrl(client: AskAlertSupabase, checkId: string): Promise<string | null> {
  const { data, error } = await remote(client).functions.invoke('visit-photo', { body: { check_id: checkId } });
  const url = (data as { url?: unknown } | null)?.url;
  return !error && typeof url === 'string' ? url : null;
}

/** Average brightness (0 to 255) below which a face cannot be made out. */
export const DARK_LIMIT = 45;

export function tooDark(luma: readonly number[]): boolean {
  if (luma.length === 0) return true;
  return luma.reduce((sum, v) => sum + v, 0) / luma.length < DARK_LIMIT;
}

type FaceDetectorLike = new () => { detect: (image: ImageBitmap) => Promise<unknown[]> };

export type PhotoCheck = { ok: true; faceChecked: boolean } | { ok: false; error: string };

/**
 * Light, and one face where the browser can count faces. Most phones cannot yet; then the count is
 * recorded as not checked and the buyer is the judge.
 */
export async function checkPhoto(file: File): Promise<PhotoCheck> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 24;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { ok: false, error: 'We could not read the photo. Try again.' };
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (tooDark(toLuma(ctx.getImageData(0, 0, canvas.width, canvas.height).data))) {
      return { ok: false, error: 'The photo is too dark. Move to better light and try again.' };
    }
    const Detector = (window as unknown as { FaceDetector?: FaceDetectorLike }).FaceDetector;
    if (!Detector) return { ok: true, faceChecked: false };
    let faces: number;
    try {
      faces = (await new Detector().detect(bitmap)).length;
    } catch {
      return { ok: true, faceChecked: false };
    }
    if (faces !== 1) {
      return { ok: false, error: 'Only your face should be in the photo. Try again.' };
    }
    return { ok: true, faceChecked: true };
  } finally {
    bitmap.close();
  }
}

const ERROR_TEXT: Record<string, string> = {
  visit_photo_not_open: 'It is too early for this photo.',
  visit_photo_retake_limit: 'You have used all the retakes for this visit. Contact support.',
  visitor_name_invalid: 'Enter the first name of the person coming, using letters only.',
  visit_photo_not_needed: 'This booking does not need a visit photo.',
  wrong_stage: 'This booking changed. Please look again.',
};

export function visitPhotoError(message: string | undefined): string {
  const code = Object.keys(ERROR_TEXT).find((c) => message?.includes(c));
  return code ? ERROR_TEXT[code]! : 'That did not go through. Please try again.';
}

type Result = { ok: true } | { ok: false; error: string };

export async function sendVisitPhoto(
  client: AskAlertSupabase,
  input: { bookingId: string; firstName: string; isOwner: boolean; file: File },
): Promise<Result> {
  const checked = await checkPhoto(input.file);
  if (!checked.ok) return checked;
  const started = await remote(client).rpc('vendor_start_visit_photo', {
    p_booking_id: input.bookingId,
    p_first_name: input.firstName,
    p_is_owner: input.isOwner,
    p_face_checked: checked.faceChecked,
  });
  if (started.error) return { ok: false, error: visitPhotoError(started.error.message) };
  const row = z.object({ check_id: z.string(), path: z.string() }).safeParse(started.data);
  if (!row.success) return { ok: false, error: visitPhotoError(undefined) };
  const uploaded = await remote(client)
    .storage.from('visit-photos')
    .upload(row.data.path, input.file, { contentType: 'image/jpeg' });
  if (uploaded.error) return { ok: false, error: 'The photo did not upload. Check your connection and try again.' };
  const submitted = await remote(client).rpc('vendor_submit_visit_photo', { p_check_id: row.data.check_id });
  return submitted.error ? { ok: false, error: visitPhotoError(submitted.error.message) } : { ok: true };
}

export async function answerVisitPhoto(client: AskAlertSupabase, checkId: string, isThePerson: boolean): Promise<Result> {
  const { error } = await remote(client).rpc('buyer_respond_visit_photo', {
    p_check_id: checkId,
    p_is_the_person: isThePerson,
  });
  return error ? { ok: false, error: visitPhotoError(error.message) } : { ok: true };
}

/** Asks the vendor to come at another time. Free while the photo is late. */
export async function moveVisit(client: AskAlertSupabase, bookingId: string, visitAt: string): Promise<Result> {
  const { error } = await remote(client).rpc('booking_propose_visit_change', {
    p_booking_id: bookingId,
    p_visit_at: visitAt,
    p_reason: 'No visit photo yet',
  });
  if (!error) return { ok: true };
  return {
    ok: false,
    error: error.message.includes('visit_time') ? 'Choose a time in the future.' : visitPhotoError(error.message),
  };
}

export async function decideWithoutPhoto(
  client: AskAlertSupabase,
  bookingId: string,
  choice: 'proceed' | 'cancel',
): Promise<Result> {
  const { error } = await remote(client).rpc('buyer_decide_missing_photo', {
    p_booking_id: bookingId,
    p_choice: choice,
  });
  return error ? { ok: false, error: visitPhotoError(error.message) } : { ok: true };
}
