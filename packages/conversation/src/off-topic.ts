/** Lightweight on-topic check for WhatsApp capture (Meta AI policy). */
const ON_TOPIC =
  /\b(need|want|book|quote|price|cost|cater|wedding|event|plumb|clean|photogra|vendor|service|request|help|budget|guests?|lekki|lagos|hire|find)\b/i;

const OFF_TOPIC =
  /\b(crypto|bitcoin|lottery|dating|nude|porn|hack|password|politics|election|joke|meme|weather only)\b/i;

export function isLikelyOffTopic(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 2) {
    return false;
  }
  if (OFF_TOPIC.test(trimmed) && !ON_TOPIC.test(trimmed)) {
    return true;
  }
  // Short gibberish without marketplace cues during early steps is handled by the machine.
  return false;
}

export const OFF_TOPIC_REPLY =
  'I can help with requests, quotes, bookings, and support on AskAlert. Reply MENU to see options, or tell me what you need.';
