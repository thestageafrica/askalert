/** Cloudflare Pages Function for /import/ only. The rest of the site is static files. */
import type { BlogEnv } from '../../src/lib/blog/serve';
import { handleShop } from '../../src/lib/shop/serve';

type Context = { request: Request; env: BlogEnv; waitUntil: (work: Promise<unknown>) => void };
export const onRequest = ({ request, env, waitUntil }: Context): Promise<Response> => handleShop('import', request, env, waitUntil);
