/**
 * "My message was wrongly hidden" belongs only to a message of the person's own that was really hidden (details masked)
 * or held (being checked, or not sent). Everything else is the one "Report a problem" form.
 */
export function ownMessageWasHidden(
  message: { from: string; filtered?: boolean; notice?: string | null },
  selfFrom: string,
): boolean {
  return message.from === selfFrom && (Boolean(message.filtered) || Boolean(message.notice));
}
