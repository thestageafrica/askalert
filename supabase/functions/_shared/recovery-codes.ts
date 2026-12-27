/** Ten one-time codes. The letters that look alike (0 o 1 l i) are left out. */
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

export const RECOVERY_CODE_COUNT = 10;

export function makeRecoveryCodes(random: (length: number) => Uint32Array = (n) => crypto.getRandomValues(new Uint32Array(n))): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const chars = Array.from(random(10), (n) => ALPHABET[n % ALPHABET.length]).join('');
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

/** As typed: any case, with or without the dash or spaces. */
export const normaliseRecoveryCode = (code: string): string => code.toLowerCase().replace(/[\s-]/g, '');
