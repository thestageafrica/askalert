/**
 * `pnpm --filter @askalert/web video:mobile`: makes public/brand/askalert-header-banner-mobile.webm, the smaller hero video for
 * phones (under 700 KB), from public/brand/askalert-header-banner.mp4. Google Chrome (installed on this computer) plays the MP4
 * and records a smaller copy with its own WebM encoder, so no video tool is needed. It plays once in real time.
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const brand = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'brand');
const source = readFileSync(join(brand, 'askalert-header-banner.mp4'));
const out = join(brand, 'askalert-header-banner-mobile.webm');
const WIDTH = Number(process.env.WIDTH ?? 640);
const BITRATE = Number(process.env.BITRATE ?? 280_000);

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
await page.route('https://video.local/**', (route) => {
  if (route.request().url().endsWith('.mp4')) return route.fulfill({ body: source, contentType: 'video/mp4' });
  return route.fulfill({ body: '<!doctype html><title>video</title>', contentType: 'text/html' });
});
await page.goto('https://video.local/');
const b64 = await page.evaluate(async ({ width, bitrate }) => {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.src = 'https://video.local/in.mp4';
  // A video that is not on the page gets no frame callbacks in headless Chrome.
  document.body.append(video);
  await new Promise((resolve, reject) => {
    video.onloadedmetadata = resolve;
    video.onerror = () => reject(new Error('this Chrome cannot play the MP4'));
  });
  const height = Math.round((video.videoHeight / video.videoWidth) * width / 2) * 2;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  const stream = canvas.captureStream(24);
  const type = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm;codecs=vp8';
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bitrate });
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const done = new Promise((resolve) => { rec.onstop = resolve; });
  let drawing = true;
  const draw = () => {
    if (!drawing) return;
    g.drawImage(video, 0, 0, width, height);
    video.requestVideoFrameCallback(draw);
  };
  await video.play();
  rec.start(500);
  video.requestVideoFrameCallback(draw);
  await new Promise((resolve) => { video.onended = resolve; });
  drawing = false;
  rec.stop();
  await done;
  const blob = new Blob(parts, { type: 'video/webm' });
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}, { width: WIDTH, bitrate: BITRATE });
await browser.close();
writeFileSync(out, Buffer.from(b64, 'base64'));
const kb = Math.round(statSync(out).size / 1024);
console.log(`brand/askalert-header-banner-mobile.webm  ${WIDTH}px wide  ${kb} KB${kb >= 700 ? '  TOO BIG: run again with a lower BITRATE' : ''}`);
process.exitCode = kb >= 700 ? 1 : 0;
