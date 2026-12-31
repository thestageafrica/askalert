/** Cloudflare Pages Function for /blog/ only. The rest of the site is static files. */
import { handleBlog, type BlogEnv } from '../../src/lib/blog/serve';

type Context = { request: Request; env: BlogEnv; waitUntil: (work: Promise<unknown>) => void };
export const onRequest = ({ request, env, waitUntil }: Context): Promise<Response> => handleBlog(request, env, waitUntil);
