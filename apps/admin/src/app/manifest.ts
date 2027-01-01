import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

/** Lets staff add Admin to their home screen. An iPhone gives push notices only to an installed app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'AskAlert Admin',
    short_name: 'AA Admin',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0F1545',
    theme_color: '#0F1545',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
