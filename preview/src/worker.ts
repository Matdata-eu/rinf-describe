// The Worker behind the Cloudflare preview sites (preview/README.md): it serves the built web
// app (web/dist) as static assets and forwards /api/ to an API, as nginx does in the web
// container. Everything it answers carries noindex: a preview is never a page to find.

interface Env {
  ASSETS: Fetcher;
  /** Where /api/ goes, e.g. https://rinf-describe.matdata.eu (no trailing slash). */
  API_ORIGIN: string;
  /** Shown in the page footer's version and in the response header, e.g. "pr-34". */
  PREVIEW_NAME?: string;
}

// The web container's security headers (web/security-headers.conf), kept in step by hand.
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tiles.openrailwaymap.org; " +
    "connect-src 'self' https://tile.openstreetmap.org https://*.tiles.openrailwaymap.org; " +
    "worker-src 'self' blob:; font-src 'self'; object-src 'none'; base-uri 'self'; " +
    "form-action 'self'; frame-ancestors 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Robots-Tag': 'noindex, nofollow',
};

function finish(res: Response, env: Env): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  if (env.PREVIEW_NAME) out.headers.set('X-Describe-Preview', env.PREVIEW_NAME);
  return out;
}

async function forwardApi(req: Request, url: URL, env: Env): Promise<Response> {
  const origin = (env.API_ORIGIN || '').replace(/\/+$/, '');
  if (!origin) return new Response('No API_ORIGIN set for this preview\n', { status: 502 });
  const target = new URL(url.pathname + url.search, origin);
  const headers = new Headers(req.headers);
  headers.delete('host');
  headers.delete('cookie');
  const ip = req.headers.get('cf-connecting-ip');
  if (ip) headers.set('X-Forwarded-For', ip);
  headers.set('X-Forwarded-Host', url.host);
  headers.set('X-Forwarded-Proto', 'https');
  const init: RequestInit = { method: req.method, headers, redirect: 'manual' };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = req.body;
  try {
    return await fetch(target, init);
  } catch (e) {
    return new Response(`API at ${origin} did not answer: ${(e as Error).message}\n`, { status: 502 });
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path.startsWith('/api/')) return finish(await forwardApi(req, url, env), env);

    // Never indexed, and no sitemaps (the web container writes these at start).
    if (path === '/robots.txt') {
      return finish(new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } }), env);
    }
    // Deployer pages such as site/privacy.html are not part of a preview; a 404, not the app,
    // so the footer leaves the privacy link out (web/src/privacy.ts).
    if (path.startsWith('/site/') || /^\/sitemap[^/]*\.xml$/.test(path)) {
      return finish(new Response('Not found\n', { status: 404, headers: { 'Content-Type': 'text/plain' } }), env);
    }

    const res = await env.ASSETS.fetch(req);
    // A missing build file is a 404, never the app (nginx: try_files $uri =404).
    if (path.startsWith('/assets/') && (res.headers.get('Content-Type') || '').startsWith('text/html')) {
      return finish(new Response('Not found\n', { status: 404, headers: { 'Content-Type': 'text/plain' } }), env);
    }
    const out = finish(res, env);
    if (path.startsWith('/assets/') && res.ok) {
      out.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (!path.startsWith('/assets/')) {
      out.headers.set('Cache-Control', 'no-cache');
    }
    return out;
  },
} satisfies ExportedHandler<Env>;
