/**
 * Vercel Serverless Function: /api/pixiv-image
 * Zero-dependency HTTPS proxy for Pixiv/pximg assets with proper Referer,
 * strict host allowlist, private-IP blocking, manual redirect verification,
 * content-type checks, and CDN caching.
 */
import dns from 'node:dns/promises';
import net from 'node:net';

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(normalized.slice(7));
  }
  const family = net.isIP(normalized);
  if (family === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(normalized)) return true;
    if (normalized.startsWith('ff')) return true;
    return false;
  }
  return true;
}

function isAllowedPixivHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'pximg.net' || h.endsWith('.pximg.net') || h === 'pixiv.net' || h.endsWith('.pixiv.net');
}

async function assertAllowedPixivUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || !isAllowedPixivHost(parsed.hostname)) {
    throw new Error('Forbidden domain');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) throw new Error('Blocked IP');
    return parsed;
  }
  const records = await dns.lookup(hostname, { all: true });
  if (!records.length || records.some((r) => isPrivateOrBlockedIp(r.address))) {
    throw new Error('Blocked resolved address');
  }
  return parsed;
}

async function fetchWithSafeRedirects(initialUrl: string, maxRedirects = 3): Promise<Response> {
  let currentUrl = initialUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const parsed = await assertAllowedPixivUrl(currentUrl);
    const res = await fetch(parsed.toString(), {
      redirect: 'manual',
      headers: {
        'Referer': 'https://www.pixiv.net/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || i === maxRedirects) throw new Error('Too many redirects');
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('Redirect limit exceeded');
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).send('Method not allowed');
  }

  const rawParam = req.query?.url;
  const imageUrl = typeof rawParam === 'string' ? rawParam.trim() : '';
  if (!imageUrl) {
    return res.status(400).send('Missing url');
  }

  let parsed: URL;
  try {
    parsed = new URL(imageUrl);
  } catch {
    return res.status(400).send('Invalid url');
  }
  if (parsed.protocol !== 'https:' || !isAllowedPixivHost(parsed.hostname)) {
    return res.status(403).send('Forbidden domain');
  }

  try {
    const imgRes = await fetchWithSafeRedirects(parsed.toString());
    if (!imgRes.ok) {
      return res.status(imgRes.status).send('Failed to fetch image upstream');
    }

    const contentType = (imgRes.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) {
      return res.status(415).send('Unsupported media type');
    }

    const contentLength = Number(imgRes.headers.get('content-length') || '0');
    if (contentLength > MAX_IMAGE_BYTES) {
      return res.status(413).send('Image too large');
    }

    const arrayBuffer = await imgRes.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
      return res.status(413).send('Image too large');
    }

    const buffer = Buffer.from(arrayBuffer);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
    return res.status(200).send(buffer);
  } catch {
    return res.status(502).send('Proxy error');
  }
}
