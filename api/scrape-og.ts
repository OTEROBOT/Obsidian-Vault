/**
 * Vercel Serverless Function: /api/scrape-og
 * Provides high-speed server-side metadata and webpage image extraction
 * with browser headers, cookie support for gallery sites, and CORS headers.
 */
import dns from 'node:dns/promises';
import net from 'node:net';

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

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

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported URL scheme');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Blocked hostname');
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('Blocked IP address');
    }
    return parsed;
  }
  const records = await dns.lookup(hostname, { all: true });
  if (!records.length || records.some((r) => isPrivateOrBlockedIp(r.address))) {
    throw new Error('Blocked resolved address');
  }
  return parsed;
}

function toSafeHttpUrl(raw: string, baseUrl?: string): string | null {
  try {
    const resolved = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

async function safeFetchWithRedirects(
  initialUrl: string,
  init: RequestInit,
  maxRedirects = 3
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    await assertSafePublicUrl(currentUrl);
    const res = await fetch(currentUrl, { ...init, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || i === maxRedirects) {
        throw new Error('Too many redirects');
      }
      const nextUrl = toSafeHttpUrl(location, currentUrl);
      if (!nextUrl) {
        throw new Error('Invalid redirect target');
      }
      currentUrl = nextUrl;
      continue;
    }
    return res;
  }
  throw new Error('Redirect limit exceeded');
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const targetUrl = req.query?.url || req.url?.split('url=')[1]?.split('&')[0];
  if (!targetUrl || typeof targetUrl !== 'string') {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  const cleanUrl = safeDecode(targetUrl);

  let parsedTarget: URL;
  try {
    parsedTarget = await assertSafePublicUrl(cleanUrl);
  } catch {
    return res.status(400).json({ error: 'Invalid or disallowed url' });
  }

  try {
    const hostname = parsedTarget.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsedTarget.pathname;
    const lowerUrl = cleanUrl.toLowerCase();

    // 1. YouTube Shortcut
    const ytMatch = cleanUrl.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
    if (ytMatch && ytMatch[1]) {
      const videoId = ytMatch[1];
      const ytImg = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
      return res.status(200).json({
        title: `YouTube Video (${videoId})`,
        description: 'Playable embedded inside Obsidian Vault',
        image: ytImg,
        candidateImages: [
          `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
          ytImg,
          `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`,
        ],
        siteName: 'YouTube',
        favicon: 'https://www.youtube.com/s/desktop/favicon.ico',
        mediaType: 'video',
      });
    }

    // 2. Direct Media files
    if (lowerUrl.match(/\.(mp4|webm|mov)(\?.*)?$/i)) {
      return res.status(200).json({
        title: pathname.split('/').pop() || 'Video File',
        description: 'Direct video stream',
        image: '',
        candidateImages: [],
        siteName: hostname,
        favicon: `${parsedTarget.origin}/favicon.ico`,
        mediaType: 'video',
      });
    }

    if (lowerUrl.match(/\.(jpg|jpeg|png|gif|webp|svg|avif)(\?.*)?$/i)) {
      return res.status(200).json({
        title: pathname.split('/').pop() || 'Image File',
        description: 'Direct image archive',
        image: cleanUrl,
        candidateImages: [cleanUrl],
        siteName: hostname,
        favicon: `${parsedTarget.origin}/favicon.ico`,
        mediaType: 'image',
      });
    }

    // 3. E-Hentai / ExHentai Semantic Pre-check
    let customCookies = '';
    if (
      hostname === 'e-hentai.org' ||
      hostname.endsWith('.e-hentai.org') ||
      hostname === 'exhentai.org' ||
      hostname.endsWith('.exhentai.org')
    ) {
      customCookies = 'nw=1';
    }

    // 4. Fetch External Webpage with Realistic Browser Headers & SSRF-safe redirects
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);

    let html = '';
    try {
      const fetchRes = await safeFetchWithRedirects(cleanUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9,th;q=0.8,ja;q=0.7',
          ...(customCookies ? { 'Cookie': customCookies } : {}),
        },
      });
      clearTimeout(timeout);
      if (fetchRes.ok) {
        const contentType = (fetchRes.headers.get('content-type') || '').toLowerCase();
        if (!contentType || contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
          const text = await fetchRes.text();
          html = text.slice(0, 1_000_000);
        }
      }
    } catch {
      clearTimeout(timeout);
    }

    const liveSnapshot = `https://s0.wp.com/mshots/v1/${encodeURIComponent(cleanUrl)}?w=800&h=450`;

    if (html) {
      const getMeta = (names: string[]): string | null => {
        for (const n of names) {
          const r1 = new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]+content=["']([^"']*)["']`, 'i');
          const r2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${n}["']`, 'i');
          const m1 = html.match(r1);
          if (m1 && m1[1]) return m1[1].trim();
          const m2 = html.match(r2);
          if (m2 && m2[1]) return m2[1].trim();
        }
        return null;
      };

      let title = getMeta(['og:title', 'twitter:title']);
      if (!title) {
        const tm = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        if (tm && tm[1]) title = tm[1].trim();
      }

      const description = getMeta(['og:description', 'twitter:description', 'description']) || '';
      const ogImageRaw = getMeta(['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src', 'image']);

      const candidateImages: string[] = [];
      const seen = new Set<string>();

      if (ogImageRaw) {
        const safeOgImage = toSafeHttpUrl(ogImageRaw, cleanUrl);
        if (safeOgImage) {
          candidateImages.push(safeOgImage);
          seen.add(safeOgImage);
        }
      }

      const imgTagRegex = /<img\b([^>]*)>/gi;
      let imgMatch;
      while ((imgMatch = imgTagRegex.exec(html)) !== null && candidateImages.length < 15) {
        const attrs = imgMatch[1];
        const srcMatch = attrs.match(/\b(?:data-(?:highres|original|src|thumb)|src)=["']([^"']+)["']/i);
        if (srcMatch && srcMatch[1]) {
          const raw = srcMatch[1].trim();
          if (
            !raw.includes('spacer') &&
            !raw.includes('pixel') &&
            !raw.includes('1x1') &&
            !raw.includes('favicon') &&
            !raw.startsWith('data:')
          ) {
            const full = toSafeHttpUrl(raw, cleanUrl);
            if (full && !seen.has(full)) {
              seen.add(full);
              candidateImages.push(full);
            }
          }
        }
      }

      const chosenImage = candidateImages.length > 0 ? candidateImages[0] : liveSnapshot;
      if (!candidateImages.includes(liveSnapshot)) {
        candidateImages.push(liveSnapshot);
      }

      const siteName = getMeta(['og:site_name', 'application-name', 'publisher']) || hostname;
      const favicon = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`;

      return res.status(200).json({
        title: title || hostname,
        description,
        image: chosenImage,
        candidateImages,
        siteName,
        favicon,
        mediaType: 'web',
      });
    }

    return res.status(200).json({
      title: hostname,
      description: 'Archived vault bookmark',
      image: liveSnapshot,
      candidateImages: [liveSnapshot],
      siteName: hostname,
      favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`,
      mediaType: 'web',
      fallback: true,
    });
  } catch {
    return res.status(200).json({
      title: 'Vault Link',
      description: '',
      image: `https://s0.wp.com/mshots/v1/${encodeURIComponent(cleanUrl)}?w=800&h=450`,
      candidateImages: [],
      mediaType: 'web',
      fallback: true,
    });
  }
}
