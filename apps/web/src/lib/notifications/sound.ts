/** The sound for a new notice in the buyer and vendor apps: the same one the admin site uses. */
const KEY = 'askalert.sound';
const LAST = 'askalert.sound.last';
const MIN_GAP_MS = 1500;
const SOURCE = '/sound/general-notification.mp3';

let audio: HTMLAudioElement | null = null;
let ready = false;

const store = (): Storage | null => (typeof window === 'undefined' ? null : window.localStorage);
const element = (): HTMLAudioElement | null => {
  if (!audio && typeof Audio !== 'undefined') audio = new Audio(SOURCE);
  return audio;
};

export const soundOn = (): boolean => store()?.getItem(KEY) !== 'off';
export function setSoundOn(on: boolean): void {
  store()?.setItem(KEY, on ? 'on' : 'off');
  if (on) void element()?.play().catch(() => undefined);
}

/** One notice sounds once, in one tab: the first tab to write its ID plays it. */
export function mayPlay(last: string | null, id: string, now: number): boolean {
  if (!last) return true;
  const cut = last.lastIndexOf('|');
  return last.slice(0, cut) !== id && now - Number(last.slice(cut + 1)) >= MIN_GAP_MS;
}

export function playNoticeSound(id: string): void {
  const box = store();
  const now = Date.now();
  if (!box || !soundOn() || !mayPlay(box.getItem(LAST), id, now)) return;
  box.setItem(LAST, `${id}|${now}`);
  const sound = element();
  if (!sound) return;
  sound.muted = false;
  sound.volume = 0.7;
  sound.currentTime = 0;
  // A browser that has not seen a tap yet refuses. The badge still changes.
  void sound.play().catch(() => undefined);
}

/** Browsers allow sound only after a tap. The first tap anywhere plays it once in silence, and later notices can be heard. */
export function readySoundOnFirstTap(): () => void {
  if (ready || typeof window === 'undefined') return () => undefined;
  const wake = () => {
    stop();
    const sound = element();
    if (!sound) return;
    sound.muted = true;
    void sound.play().then(() => {
      sound.pause();
      sound.currentTime = 0;
      sound.muted = false;
      ready = true;
    }).catch(() => { sound.muted = false; });
  };
  const stop = () => {
    window.removeEventListener('pointerup', wake);
    window.removeEventListener('keydown', wake);
  };
  window.addEventListener('pointerup', wake);
  window.addEventListener('keydown', wake);
  return stop;
}
