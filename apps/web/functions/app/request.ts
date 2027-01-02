/**
 * Cloudflare Pages Function for /app/request only, an address with no page that approved WhatsApp templates have on their button.
 * With a request id it opens that request, without one the list of requests. The query string is kept, and the answer names a path
 * and no host, so www and the bare domain both stay where they are. The pages under /app/request/ are not touched.
 */
export const onRequest = ({ request }: { request: Request }): Response => {
  const { search, searchParams } = new URL(request.url);
  const page = /^[\w-]{1,80}$/.test(searchParams.get('id') ?? '') ? '/app/request/open/' : '/app/requests/';
  return new Response(null, { status: 302, headers: { location: `${page}${search}`, 'cache-control': 'no-store' } });
};
