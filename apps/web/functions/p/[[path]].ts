/** Cloudflare Pages Function for /p/ only. The rest of the site is static files. */
import { handleInvite, type InviteEnv } from '../../src/lib/plug/invite-link';

export const onRequest = ({ request, env }: { request: Request; env: InviteEnv }): Promise<Response> => handleInvite(request, env);
