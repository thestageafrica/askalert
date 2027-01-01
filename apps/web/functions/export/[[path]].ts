/** Cloudflare Pages Function for /export/ only. The rest of the site is static files. */
import type { BlogEnv } from '../../src/lib/blog/serve';
import { handleShop } from '../../src/lib/shop/serve';

type Context = { request: Request; env: BlogEnv; waitUntil: (work: Promise<unknown>) => void };
export const onRequest = ({ request, env, waitUntil }: Context): Promise<Response> => handleShop('export', request, env, waitUntil);
