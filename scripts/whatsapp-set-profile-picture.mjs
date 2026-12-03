/**
 * Upload a square image and set it as the WhatsApp Cloud API business profile photo.
 *
 * Required env (do not commit real values):
 *   META_APP_ID
 *   WHATSAPP_PHONE_NUMBER_ID
 *   WHATSAPP_ACCESS_TOKEN   (system user or user token with whatsapp_business_management)
 *   PROFILE_IMAGE_PATH      (optional; defaults to the wordmark profile asset)
 *
 * Example (PowerShell):
 *   $env:META_APP_ID="123"
 *   $env:WHATSAPP_PHONE_NUMBER_ID="456"
 *   $env:WHATSAPP_ACCESS_TOKEN="EAAB..."
 *   $env:PROFILE_IMAGE_PATH="apps/web/public/brand/askalert-whatsapp-profile-wordmark.jpg"
 *   node scripts/whatsapp-set-profile-picture.mjs
 */
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const GRAPH = process.env.WHATSAPP_GRAPH_VERSION || 'v21.0';
const appId = process.env.META_APP_ID;
const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
const token = process.env.WHATSAPP_ACCESS_TOKEN;
const imagePath = resolve(
  process.env.PROFILE_IMAGE_PATH ||
    'apps/web/public/brand/askalert-whatsapp-profile-wordmark.jpg',
);

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!appId) fail('Missing META_APP_ID');
if (!phoneNumberId) fail('Missing WHATSAPP_PHONE_NUMBER_ID');
if (!token) fail('Missing WHATSAPP_ACCESS_TOKEN');

const fileStat = statSync(imagePath);
const fileBytes = readFileSync(imagePath);
const lower = imagePath.toLowerCase();
const fileType = lower.endsWith('.png')
  ? 'image/png'
  : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
    ? 'image/jpeg'
    : null;
if (!fileType) fail('PROFILE_IMAGE_PATH must be .jpg, .jpeg, or .png');

const fileName = imagePath.split(/[\\/]/).pop() || 'profile.jpg';

console.log('1/3 Starting upload session…');
const sessionUrl = new URL(`https://graph.facebook.com/${GRAPH}/${appId}/uploads`);
sessionUrl.searchParams.set('file_name', fileName);
sessionUrl.searchParams.set('file_length', String(fileStat.size));
sessionUrl.searchParams.set('file_type', fileType);
sessionUrl.searchParams.set('access_token', token);

const sessionRes = await fetch(sessionUrl, { method: 'POST' });
const sessionJson = await sessionRes.json();
if (!sessionRes.ok || !sessionJson.id) {
  fail(`Upload session failed: ${JSON.stringify(sessionJson)}`);
}
console.log(`   session: ${sessionJson.id}`);

console.log('2/3 Uploading image bytes…');
const uploadRes = await fetch(`https://graph.facebook.com/${GRAPH}/${sessionJson.id}`, {
  method: 'POST',
  headers: {
    Authorization: `OAuth ${token}`,
    file_offset: '0',
  },
  body: fileBytes,
});
const uploadJson = await uploadRes.json();
if (!uploadRes.ok || !uploadJson.h) {
  fail(`Binary upload failed: ${JSON.stringify(uploadJson)}`);
}
console.log('   handle received');

console.log('3/3 Setting WhatsApp business profile picture…');
const profileRes = await fetch(
  `https://graph.facebook.com/${GRAPH}/${phoneNumberId}/whatsapp_business_profile`,
  {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      profile_picture_handle: uploadJson.h,
    }),
  },
);
const profileJson = await profileRes.json();
if (!profileRes.ok || profileJson.success !== true) {
  fail(`Profile update failed: ${JSON.stringify(profileJson)}`);
}

console.log('Done. Profile picture updated.');
console.log('Open the AskAlert chat on your phone to confirm (may take a minute to refresh).');
