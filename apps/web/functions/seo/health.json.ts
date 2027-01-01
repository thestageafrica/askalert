/** Cloudflare Pages Function: what the public pages say to search engines now, read by the SEO page in Admin. */
import type { BlogEnv } from '../../src/lib/blog/serve';
import { handleHealth } from '../../src/lib/seo/serve';

export const onRequestGet = ({ request, env, waitUntil }: { request: Request; env: BlogEnv; waitUntil: (work: Promise<unknown>) => void }): Promise<Response> => handleHealth(request, env, waitUntil);
