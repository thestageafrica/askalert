/** Why the microphone did not start, in words a person can act on. Each cause has its own message. */
export type MicProblem = 'denied' | 'blocked' | 'none' | 'busy' | 'unsupported' | 'in_app' | 'site' | 'insecure' | 'unknown';

export const MIC_WORDS: Readonly<Record<MicProblem, string>> = {
  denied: 'You did not allow the microphone. Tap Try again, then choose Allow.',
  blocked: 'The microphone is turned off for this site in your browser. Tap the icon beside the web address, open Permissions, allow Microphone, then try again.',
  none: 'We could not find a microphone on this device. Please type it instead.',
  busy: 'Another app is using the microphone. End the call or close that app, then try again.',
  unsupported: 'This browser cannot record. Open askalert.com in Chrome or Safari, or type it instead.',
  in_app: 'You opened AskAlert inside another app, and that app does not share the microphone. Open askalert.com in Chrome or Safari, or type it instead.',
  site: 'Something on our side is stopping the microphone on this page. Please type it instead while we fix it.',
  insecure: 'The browser gives the microphone only to a secure page. Open https://www.askalert.com and try again.',
  unknown: 'The microphone did not start. Try again, or type it instead.',
};

/** Facebook, Instagram, TikTok, X, LinkedIn and other Android apps that show a page inside themselves. */
export const isInAppBrowser = (agent: string): boolean => /FBAN|FBAV|FB_IAB|Instagram|TikTok|musical_ly|Twitter|LinkedInApp|Snapchat|Line\/|; wv\)/i.test(agent);

type Where = { secure: boolean; canRecord: boolean; siteAllows: boolean; agent: string };

/** Known before the browser is asked. Null when it is worth asking. */
export function micProblemBefore({ secure, canRecord, siteAllows, agent }: Where): MicProblem | null {
  if (!secure) return 'insecure';
  if (!siteAllows) return 'site';
  if (!canRecord) return isInAppBrowser(agent) ? 'in_app' : 'unsupported';
  return null;
}

/** What the browser's own error means. `permission` is what it says about this site now. */
export function micProblemAfter(errorName: string, permission: string | null, agent: string): MicProblem {
  switch (errorName) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return isInAppBrowser(agent) ? 'in_app' : permission === 'denied' ? 'blocked' : 'denied';
    case 'SecurityError':
      return 'site';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'none';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    case 'NotSupportedError':
    case 'TypeError':
      return 'unsupported';
    default:
      return 'unknown';
  }
}

type PolicyDocument = Document & { permissionsPolicy?: { allowsFeature: (f: string) => boolean }; featurePolicy?: { allowsFeature: (f: string) => boolean } };

export async function askForMicrophone(canRecord: boolean): Promise<{ stream: MediaStream } | { problem: MicProblem }> {
  const agent = navigator.userAgent;
  const policy = (document as PolicyDocument).permissionsPolicy ?? (document as PolicyDocument).featurePolicy;
  const before = micProblemBefore({ secure: window.isSecureContext, siteAllows: policy?.allowsFeature('microphone') ?? true, canRecord: canRecord && Boolean(navigator.mediaDevices?.getUserMedia), agent });
  if (before) return { problem: before };
  try {
    return { stream: await navigator.mediaDevices.getUserMedia({ audio: true }) };
  } catch (error) {
    // Not every browser answers this one. Then the error alone decides.
    const permission = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).then((p) => p.state, () => null);
    return { problem: micProblemAfter(error instanceof Error || error instanceof DOMException ? error.name : '', permission ?? null, agent) };
  }
}

/** How loud it is now, as a few bars between 0 and 1. */
export function levelBars(samples: Uint8Array, bars: number): number[] {
  const size = Math.max(1, Math.floor(samples.length / bars));
  return Array.from({ length: bars }, (_, b) => {
    let peak = 0;
    for (let i = b * size; i < Math.min((b + 1) * size, samples.length); i += 1) peak = Math.max(peak, Math.abs((samples[i] ?? 128) - 128) / 128);
    return Math.min(1, peak * 1.6);
  });
}

export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
