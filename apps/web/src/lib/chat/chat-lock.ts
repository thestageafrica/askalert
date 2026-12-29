/**
 * An open chat fills exactly the part of the phone screen that can be seen, and the page behind it does not scroll. Banners above the chat take
 * room from the messages, so the message box is always in view. On a wide screen the page is a normal one.
 */
export const CHAT_LOCK = 'fixed inset-0 z-10 flex flex-col overflow-hidden lg:relative lg:inset-auto lg:z-auto lg:block lg:min-h-screen';
export const CHAT_BODY = 'min-h-0 flex-1 max-w-none overflow-y-auto';
