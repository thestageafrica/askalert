/** Cloudflare Pages Function: the page's file with the SEO words staff saved. It gives the plain file while they are off or when anything fails. */
import type { BlogEnv } from '../src/lib/blog/serve';
import { handlePage } from '../src/lib/seo/serve';

export const onRequest = ({ request, env, waitUntil }: { request: Request; env: BlogEnv; waitUntil: (work: Promise<unknown>) => void }): Promise<Response> => handlePage('how_it_works', request, env, waitUntil);
