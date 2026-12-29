import { replaceWhatsAppUserIds } from '@askalert/core';
import type { MaskResult } from './types';

const DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

const MASK = '[hidden]';

/** Official AskAlert hosts stay visible in bot replies (claim, app, upgrade links). */
const ALLOWED_LINK_HOSTS = new Set([
  'askalert.com',
  'www.askalert.com',
  'admin.askalert.com',
]);

function isAllowedAskAlertUrl(raw: string): boolean {
  try {
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const host = new URL(withProtocol).hostname.toLowerCase();
    return ALLOWED_LINK_HOSTS.has(host);
  } catch {
    return false;
  }
}

/** Words that follow "insta", "ig" or "snap" in ordinary talk. The same list as mask_relay_contacts in the database. */
const HANDLE_STOP =
  'down|up|not|the|a|an|my|your|on|off|fine|ok|okay|working|same|available|open|there|here|this|that|faster|better|easier|slow|free|bad|good|broken|busy|for|to|and|or|is|na|now|pot|later|tomorrow|today|yesterday|page|story|stories|post|posts|reel|reels|photo|photos|picture|pictures|pics|shot|shots|video|videos|live|account|handle|username|number|message|chat|group|link|app|too|also|please|abeg|just|yet|new|old|gone|private|public|hacked|back|nice|dead|blocked|updated|active|tonight|morning|week|weekend|full|empty|looking|verified';
const NAME = `@?(?!(?:${HANDLE_STOP})(?![a-z0-9._]))[a-z0-9._]{3,}`;

/** "IG: name", "snap - name", "my insta name", or a message that is just "insta name". The lead-in is kept. */
const HANDLE_FORMS: readonly RegExp[] = [
  new RegExp(`()(?<![a-z])(?:instagram|insta|snapchat|snap|ig)\\s*(?:[:=]|\\s[-–—]\\s)\\s*${NAME}`, 'gi'),
  new RegExp(`((?<![a-z])(?:my|our|add|follow|me\\s+on)\\s+(?:insta|ig|snap)\\s+(?:(?:is|na)\\s+)?)${NAME}`, 'gi'),
  new RegExp(`(^\\s*|[.!?,;:]\\s*)(?:insta|ig|snap)\\s+${NAME}(?=\\s*(?:$|[.!?,;]))`, 'gi'),
  new RegExp(`((?<![a-z])(?:whats\\s?app|wa)\\s+(?:user\\s?name|handle)\\s*(?:is\\s|:|=)\\s*)@?[a-z0-9._]{3,}`, 'gi'),
];

function replaceDigitLookalikes(input: string): string {
  return input
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8');
}

function expandSpelledDigits(input: string): string {
  return input.replace(
    /\b(?:zero|oh|o|one|two|three|four|five|six|seven|eight|nine)(?:[\s\-.]*(?:zero|oh|o|one|two|three|four|five|six|seven|eight|nine)){6,}\b/gi,
    (match) => {
      const parts = match.toLowerCase().split(/[\s\-.]+/).filter(Boolean);
      return parts.map((part) => DIGIT_WORDS[part] ?? '').join('');
    },
  );
}

function normalizeForPhoneScan(input: string): string {
  return replaceDigitLookalikes(expandSpelledDigits(input));
}

function collectPhoneMatches(text: string): string[] {
  const patterns: RegExp[] = [
    /\+?\s*234[\s.\-]*\(?(?:0)?[\s.\-]*[789](?:[\s.\-]*\d){9}\b/gi,
    /(?<!\d)0[\s.\-]*[789][\s.\-]*[01](?:[\s.\-]*\d){8}\b/gi,
    /(?<!\d)(?:\+?234|0)[789][01]\d{8}\b/gi,
  ];
  const found = new Set<string>();
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (match[0]) {
        found.add(match[0]);
      }
    }
  }
  return [...found];
}

function phoneWindowPattern(compactDigits: string): RegExp {
  const body = compactDigits
    .split('')
    .map((digit) => {
      if (digit === '0') {
        return '[0Oo]';
      }
      if (digit === '1') {
        return '[1Il|]';
      }
      if (digit === '5') {
        return '[5Ss]';
      }
      if (digit === '8') {
        return '[8Bb]';
      }
      return digit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('[\\s.\\-()]*');
  return new RegExp(body, 'i');
}

/** A chat's text with the phone numbers the database allowed set aside, so masking cannot touch them. */
export type RelayPhonePass = { body: string; kept: string[] };

/** kept[n] goes back where chr(58201 + n) stands, as written by the database function relay_set_aside_phones. */
export function restoreKeptPhones(text: string, kept: readonly string[]): string {
  return kept.reduce((out, value, index) => out.split(String.fromCharCode(58201 + index)).join(value), text);
}

/**
 * Mask Nigerian contact details before relay. Pure and side-effect free.
 */
export function maskContactDetails(text: string): MaskResult {
  let next = text;
  const reasons = new Set<string>();

  const emailRe = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
  if (emailRe.test(next)) {
    next = next.replace(emailRe, MASK);
    reasons.add('email');
  }

  const urlRe = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  next = next.replace(urlRe, (match) => {
    if (isAllowedAskAlertUrl(match)) {
      return match;
    }
    reasons.add('link');
    return MASK;
  });

  const withoutIds = replaceWhatsAppUserIds(next, MASK);
  if (withoutIds !== next) {
    next = withoutIds;
    reasons.add('social');
  }

  const handleRe = /(^|[\s(])[@#][A-Za-z0-9._]{2,}\b/g;
  if (handleRe.test(next)) {
    next = next.replace(handleRe, `$1${MASK}`);
    reasons.add('social');
  }

  for (const form of HANDLE_FORMS) {
    next = next.replace(form, (_match, lead: string) => {
      reasons.add('social');
      return `${lead}${MASK}`;
    });
  }

  const phraseRe =
    /\b(?:call\s*me|dm\s*me|text\s*me|whatsapp\s*me|wa\s*me|hit\s*me\s*up|ping\s*me|reach\s*me)\b/gi;
  if (phraseRe.test(next)) {
    next = next.replace(phraseRe, MASK);
    reasons.add('phrase');
  }

  const scanTargets = [next, normalizeForPhoneScan(next)];
  for (const target of scanTargets) {
    for (const raw of collectPhoneMatches(target)) {
      if (next.includes(raw)) {
        next = next.split(raw).join(MASK);
        reasons.add('phone');
        continue;
      }
      const compact = raw.replace(/[\s.\-()+]/g, '');
      if (compact.length < 10) {
        continue;
      }
      const windowRe = phoneWindowPattern(compact);
      if (windowRe.test(next)) {
        next = next.replace(windowRe, MASK);
        reasons.add('phone');
      }
    }
  }

  const spelled = expandSpelledDigits(next);
  if (spelled !== next) {
    for (const phone of collectPhoneMatches(spelled)) {
      next = spelled.split(phone).join(MASK);
      reasons.add('phone');
    }
  }

  return {
    text: next,
    masked: reasons.size > 0,
    reasons: [...reasons],
  };
}
