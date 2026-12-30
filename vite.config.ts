import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'path';
import sharp from 'sharp';
import { defineConfig, Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const ALLOWED_TWITTER_HOSTS = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com']);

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

async function safeFetchWithRedirects(
  initialUrl: string,
  init: RequestInit,
  hostValidator?: (parsed: URL) => boolean,
  maxRedirects = 3
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const parsed = await assertSafePublicUrl(currentUrl);
    if (hostValidator && !hostValidator(parsed)) {
      throw new Error('Forbidden domain');
    }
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

// High-speed in-memory buffer cache for transcoded WebP/AVIF assets (max 150 items)
const imageBufferCache = new Map<string, { buffer: Buffer; contentType: string }>();
function setCache(key: string, data: { buffer: Buffer; contentType: string }) {
  if (imageBufferCache.size > 150) {
    const oldestKey = imageBufferCache.keys().next().value;
    if (oldestKey) imageBufferCache.delete(oldestKey);
  }
  imageBufferCache.set(key, data);
}

function openGraphScraperPlugin(): Plugin {
  return {
    name: 'opengraph-scraper',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url) return next();

        // 1. Health check endpoint
        if (req.url === '/api/health' || req.url.startsWith('/api/health?')) {
          res.setHeader('Content-Type', 'application/json');
          res.statusCode = 200;
          res.end(JSON.stringify({ status: 'ok', name: 'Obsidian Vault API', timestamp: new Date().toISOString() }));
          return;
        }

        // 2. Twitter / X oEmbed Proxy endpoint
        if (req.url.startsWith('/api/twitter-oembed')) {
          try {
            const reqUrl = new URL(req.url, 'http://localhost:3000');
            const tweetUrl = reqUrl.searchParams.get('url');
            if (!tweetUrl) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Missing url parameter' }));
              return;
            }

            let parsedTweet: URL;
            try {
              parsedTweet = new URL(tweetUrl);
            } catch {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Invalid url parameter' }));
              return;
            }
            if (parsedTweet.protocol !== 'https:' || !ALLOWED_TWITTER_HOSTS.has(parsedTweet.hostname.toLowerCase())) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 403;
              res.end(JSON.stringify({ error: 'Only X/Twitter HTTPS URLs are allowed' }));
              return;
            }

            const oembedApi = `https://publish.x.com/oembed?url=${encodeURIComponent(parsedTweet.toString())}&theme=dark&align=center&dnt=true&omit_script=true`;
            const oembedRes = await fetch(oembedApi, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                'Accept': 'application/json',
              },
            });

            if (!oembedRes.ok) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = oembedRes.status;
              res.end(JSON.stringify({ error: 'Failed to fetch tweet oEmbed from X' }));
              return;
            }

            const oembedJson = await oembedRes.json();
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            res.statusCode = 200;
            res.end(JSON.stringify(oembedJson));
            return;
          } catch {
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 500;
            res.end(JSON.stringify({ error: 'Server error fetching tweet oEmbed' }));
            return;
          }
        }

        // 3. Pixiv Artwork Info endpoint
        if (req.url.startsWith('/api/pixiv-info')) {
          try {
            const reqUrl = new URL(req.url, 'http://localhost:3000');
            let illustId = reqUrl.searchParams.get('id');
            const inputUrl = reqUrl.searchParams.get('url');

            if (!illustId && inputUrl) {
              const m1 = inputUrl.match(/artworks\/(\d+)/i);
              const m2 = inputUrl.match(/[?&]illust_id=(\d+)/i);
              illustId = m1 ? m1[1] : (m2 ? m2[1] : null);
            }

            if (!illustId || !/^\d{1,20}$/.test(illustId)) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Invalid Pixiv illust id or url' }));
              return;
            }

            const ajaxUrl = `https://www.pixiv.net/ajax/illust/${illustId}`;
            const pixivRes = await fetch(ajaxUrl, {
              headers: {
                'Referer': `https://www.pixiv.net/artworks/${illustId}`,
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                'Accept': 'application/json',
              },
            });

            if (!pixivRes.ok) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = pixivRes.status;
              res.end(JSON.stringify({ error: 'Failed to fetch Pixiv artwork info' }));
              return;
            }

            const rawJson = await pixivRes.json();
            const b = rawJson.body;
            if (!b) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 404;
              res.end(JSON.stringify({ error: 'Pixiv artwork body not found' }));
              return;
            }

            const pageCount = Math.min(Math.max(Number(b.pageCount) || 1, 1), 200);
            const regularTemplate = b.urls?.regular || '';
            const originalTemplate = b.urls?.original || '';

            const pages: Array<{ index: number; regular: string; original: string; proxiedRegular: string; proxiedOriginal: string }> = [];
            for (let i = 0; i < pageCount; i++) {
              const regularUrl = regularTemplate.replace('_p0_', `_p${i}_`);
              const originalUrl = originalTemplate.replace('_p0.', `_p${i}.`);
              pages.push({
                index: i,
                regular: regularUrl,
                original: originalUrl,
                proxiedRegular: `/api/pixiv-image?url=${encodeURIComponent(regularUrl)}`,
                proxiedOriginal: `/api/pixiv-image?url=${encodeURIComponent(originalUrl)}`,
              });
            }

            const result = {
              id: illustId,
              title: b.title || `Pixiv #${illustId}`,
              description: b.description || '',
              userName: b.userName || 'Unknown Artist',
              userId: /^\d+$/.test(String(b.userId || '')) ? String(b.userId) : '',
              userAvatar: b.profileImageUrl ? `/api/pixiv-image?url=${encodeURIComponent(b.profileImageUrl)}` : '',
              tags: Array.isArray(b.tags?.tags) ? b.tags.tags.map((t: any) => t.tag) : [],
              pageCount,
              width: b.width,
              height: b.height,
              createDate: b.createDate,
              pages,
              thumbnailUrl: pages[0]?.proxiedRegular || `https://embed.pixiv.net/decorate.php?illust_id=${illustId}`,
              decorateUrl: `https://embed.pixiv.net/decorate.php?illust_id=${illustId}`,
              rawRegularUrl: b.urls?.regular,
              rawOriginalUrl: b.urls?.original,
            };

            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Cache-Control', 'public, max-age=1800');
            res.statusCode = 200;
            res.end(JSON.stringify(result));
            return;
          } catch {
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 500;
            res.end(JSON.stringify({ error: 'Server error fetching Pixiv artwork' }));
            return;
          }
        }

        // 4. Pixiv Image Proxy endpoint with progressive WebP/AVIF transcoding & caching
        if (req.url.startsWith('/api/pixiv-image')) {
          try {
            const reqUrl = new URL(req.url, 'http://localhost:3000');
            const imageUrl = reqUrl.searchParams.get('url');

            if (!imageUrl) {
              res.statusCode = 400;
              res.end('Missing url');
              return;
            }

            let parsed: URL;
            try {
              parsed = new URL(imageUrl);
            } catch {
              res.statusCode = 400;
              res.end('Invalid url');
              return;
            }
            if (parsed.protocol !== 'https:' || !isAllowedPixivHost(parsed.hostname)) {
              res.statusCode = 403;
              res.end('Forbidden domain');
              return;
            }

            const targetWidth = parseInt(reqUrl.searchParams.get('w') || '0', 10);
            const quality = Math.min(100, Math.max(30, parseInt(reqUrl.searchParams.get('q') || '80', 10)));
            const acceptHeader = req.headers['accept'] || '';
            const requestedFmt = reqUrl.searchParams.get('fmt');

            let format: 'avif' | 'webp' | 'jpeg' = 'webp';
            if (requestedFmt === 'avif' || (!requestedFmt && acceptHeader.includes('image/avif'))) {
              format = 'avif';
            } else if (requestedFmt === 'jpeg') {
              format = 'jpeg';
            }

            const cacheKey = `pixiv:${parsed.toString()}:w=${targetWidth}:q=${quality}:f=${format}`;
            const cached = imageBufferCache.get(cacheKey);
            if (cached) {
              res.setHeader('Content-Type', cached.contentType);
              res.setHeader('Content-Length', cached.buffer.length);
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
              res.setHeader('Vary', 'Accept');
              res.statusCode = 200;
              res.end(cached.buffer);
              return;
            }

            const imgRes = await safeFetchWithRedirects(
              parsed.toString(),
              {
                headers: {
                  'Referer': 'https://www.pixiv.net/',
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                },
              },
              (p) => p.protocol === 'https:' && isAllowedPixivHost(p.hostname)
            );

            if (!imgRes.ok) {
              res.statusCode = imgRes.status;
              res.end('Failed to fetch image upstream');
              return;
            }

            const upstreamType = (imgRes.headers.get('content-type') || '').toLowerCase();
            if (!upstreamType.startsWith('image/')) {
              res.statusCode = 415;
              res.end('Unsupported media type');
              return;
            }
            const contentLength = Number(imgRes.headers.get('content-length') || '0');
            if (contentLength > MAX_IMAGE_BYTES) {
              res.statusCode = 413;
              res.end('Image too large');
              return;
            }

            const arrayBuffer = await imgRes.arrayBuffer();
            if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
              res.statusCode = 413;
              res.end('Image too large');
              return;
            }
            let transformer = sharp(Buffer.from(arrayBuffer));

            if (targetWidth > 0 && targetWidth < 3000) {
              transformer = transformer.resize({ width: targetWidth, withoutEnlargement: true });
            }

            let outputBuffer: Buffer;
            let finalContentType: string;

            if (format === 'avif') {
              outputBuffer = await transformer.avif({ quality, effort: 4 }).toBuffer();
              finalContentType = 'image/avif';
            } else if (format === 'jpeg') {
              outputBuffer = await transformer.jpeg({ quality, progressive: true }).toBuffer();
              finalContentType = 'image/jpeg';
            } else {
              outputBuffer = await transformer.webp({ quality, effort: 4 }).toBuffer();
              finalContentType = 'image/webp';
            }

            setCache(cacheKey, { buffer: outputBuffer, contentType: finalContentType });

            res.setHeader('Content-Type', finalContentType);
            res.setHeader('Content-Length', outputBuffer.length);
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            res.setHeader('Vary', 'Accept');
            res.statusCode = 200;
            res.end(outputBuffer);
            return;
          } catch {
            res.statusCode = 500;
            res.end('Proxy error');
            return;
          }
        }

        // 4.1. General Image Optimizer endpoint (WebP/AVIF progressive transcoding for external URLs)
        if (req.url.startsWith('/api/optimize-image')) {
          try {
            const reqUrl = new URL(req.url, 'http://localhost:3000');
            const targetUrl = reqUrl.searchParams.get('url');

            if (!targetUrl) {
              res.statusCode = 400;
              res.end('Invalid url parameter');
              return;
            }

            let parsedTarget: URL;
            try {
              parsedTarget = await assertSafePublicUrl(targetUrl);
            } catch {
              res.statusCode = 403;
              res.end('Invalid or disallowed url');
              return;
            }

            const targetWidth = parseInt(reqUrl.searchParams.get('w') || '0', 10);
            const quality = Math.min(100, Math.max(30, parseInt(reqUrl.searchParams.get('q') || '80', 10)));
            const acceptHeader = req.headers['accept'] || '';
            const requestedFmt = reqUrl.searchParams.get('fmt');

            let format: 'avif' | 'webp' | 'jpeg' = 'webp';
            if (requestedFmt === 'avif' || (!requestedFmt && acceptHeader.includes('image/avif'))) {
              format = 'avif';
            } else if (requestedFmt === 'jpeg') {
              format = 'jpeg';
            }

            const cacheKey = `opt:${parsedTarget.toString()}:w=${targetWidth}:q=${quality}:f=${format}`;
            const cached = imageBufferCache.get(cacheKey);
            if (cached) {
              res.setHeader('Content-Type', cached.contentType);
              res.setHeader('Content-Length', cached.buffer.length);
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
              res.setHeader('Vary', 'Accept');
              res.statusCode = 200;
              res.end(cached.buffer);
              return;
            }

            const fetchRes = await safeFetchWithRedirects(parsedTarget.toString(), {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
              },
            });

            if (!fetchRes.ok) {
              res.statusCode = fetchRes.status;
              res.end('Failed to fetch image upstream');
              return;
            }

            const upstreamType = (fetchRes.headers.get('content-type') || '').toLowerCase();
            if (!upstreamType.startsWith('image/')) {
              res.statusCode = 415;
              res.end('Unsupported media type');
              return;
            }
            const contentLength = Number(fetchRes.headers.get('content-length') || '0');
            if (contentLength > MAX_IMAGE_BYTES) {
              res.statusCode = 413;
              res.end('Image too large');
              return;
            }

            const arrayBuffer = await fetchRes.arrayBuffer();
            if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
              res.statusCode = 413;
              res.end('Image too large');
              return;
            }
            let transformer = sharp(Buffer.from(arrayBuffer));

            if (targetWidth > 0 && targetWidth < 3000) {
              transformer = transformer.resize({ width: targetWidth, withoutEnlargement: true });
            }

            let outputBuffer: Buffer;
            let finalContentType: string;

            if (format === 'avif') {
              outputBuffer = await transformer.avif({ quality, effort: 4 }).toBuffer();
              finalContentType = 'image/avif';
            } else if (format === 'jpeg') {
              outputBuffer = await transformer.jpeg({ quality, progressive: true }).toBuffer();
              finalContentType = 'image/jpeg';
            } else {
              outputBuffer = await transformer.webp({ quality, effort: 4 }).toBuffer();
              finalContentType = 'image/webp';
            }

            setCache(cacheKey, { buffer: outputBuffer, contentType: finalContentType });

            res.setHeader('Content-Type', finalContentType);
            res.setHeader('Content-Length', outputBuffer.length);
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            res.setHeader('Vary', 'Accept');
            res.statusCode = 200;
            res.end(outputBuffer);
            return;
          } catch {
            res.statusCode = 500;
            res.end('Optimization error');
            return;
          }
        }

        // 5. OpenGraph metadata scraping endpoint
        if (req.url.startsWith('/api/scrape-og')) {
          let targetUrl: string | null = null;
          try {
            const reqUrl = new URL(req.url, 'http://localhost:3000');
            targetUrl = reqUrl.searchParams.get('url');

            if (!targetUrl) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Missing url parameter' }));
              return;
            }

            let parsedTarget: URL;
            try {
              parsedTarget = await assertSafePublicUrl(targetUrl);
            } catch {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 403;
              res.end(JSON.stringify({ error: 'Invalid or disallowed url' }));
              return;
            }

            const cleanTargetUrl = parsedTarget.toString();
            const lowerUrl = cleanTargetUrl.toLowerCase();
            const lowerHost = parsedTarget.hostname.toLowerCase();

            // YouTube shortcut
            const ytMatch = cleanTargetUrl.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
            if (ytMatch && ytMatch[1]) {
              const videoId = ytMatch[1];
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 200;
              res.end(JSON.stringify({
                title: `YouTube Media (${videoId})`,
                description: 'Playable embedded inside Obsidian Vault',
                image: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
                siteName: 'YouTube',
                favicon: 'https://www.youtube.com/s/desktop/favicon.ico',
                mediaType: 'video',
              }));
              return;
            }

            // Direct Video
            if (lowerUrl.match(/\.(mp4|webm|mov)(\?.*)?$/i)) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 200;
              res.end(JSON.stringify({
                title: path.basename(parsedTarget.pathname),
                description: 'Direct video stream',
                image: '',
                siteName: parsedTarget.hostname,
                favicon: `${parsedTarget.origin}/favicon.ico`,
                mediaType: 'video',
              }));
              return;
            }

            // Direct Audio
            if (lowerUrl.match(/\.(mp3|wav|ogg|aac|flac|m4a)(\?.*)?$/i)) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 200;
              res.end(JSON.stringify({
                title: path.basename(parsedTarget.pathname),
                description: 'Direct audio stream',
                image: '',
                siteName: parsedTarget.hostname,
                favicon: `${parsedTarget.origin}/favicon.ico`,
                mediaType: 'audio',
              }));
              return;
            }

            // Direct Image
            if (lowerUrl.match(/\.(jpg|jpeg|png|gif|webp|svg)(\?.*)?$/i)) {
              res.setHeader('Content-Type', 'application/json');
              res.statusCode = 200;
              res.end(JSON.stringify({
                title: path.basename(parsedTarget.pathname),
                description: 'Direct image archive',
                image: cleanTargetUrl,
                siteName: parsedTarget.hostname,
                favicon: `${parsedTarget.origin}/favicon.ico`,
                mediaType: 'image',
              }));
              return;
            }

            // Pixiv Artwork Shortcut
            if (lowerHost === 'pixiv.net' || lowerHost.endsWith('.pixiv.net')) {
              const pixivMatch = cleanTargetUrl.match(/artworks\/(\d+)/i) || cleanTargetUrl.match(/[?&]illust_id=(\d+)/i);
              if (pixivMatch && pixivMatch[1]) {
                const illustId = pixivMatch[1];
                try {
                  const ajaxUrl = `https://www.pixiv.net/ajax/illust/${illustId}`;
                  const pixivRes = await fetch(ajaxUrl, {
                    headers: {
                      'Referer': `https://www.pixiv.net/artworks/${illustId}`,
                      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                      'Accept': 'application/json',
                    },
                  });
                  if (pixivRes.ok) {
                    const data = await pixivRes.json();
                    const b = data?.body;
                    if (b) {
                      const regularImg = b.urls?.regular ? `/api/pixiv-image?url=${encodeURIComponent(b.urls.regular)}` : `https://embed.pixiv.net/decorate.php?illust_id=${illustId}`;
                      const pageCount = b.pageCount || 1;
                      const candidateImages: string[] = [];
                      for (let i = 0; i < Math.min(pageCount, 10); i++) {
                        const pUrl = b.urls?.regular?.replace('_p0_', `_p${i}_`);
                        if (pUrl) candidateImages.push(`/api/pixiv-image?url=${encodeURIComponent(pUrl)}`);
                      }
                      if (candidateImages.length === 0) candidateImages.push(regularImg);

                      res.setHeader('Content-Type', 'application/json');
                      res.statusCode = 200;
                      res.end(JSON.stringify({
                        title: `${b.title} - ${b.userName}`,
                        description: `Pixiv illustration by ${b.userName} (${pageCount} page${pageCount > 1 ? 's' : ''})`,
                        image: regularImg,
                        candidateImages,
                        siteName: `Pixiv (${b.userName})`,
                        favicon: 'https://www.pixiv.net/favicon.ico',
                        mediaType: 'image',
                      }));
                      return;
                    }
                  }
                } catch {}
              }
            }

            // Twitter / X Status Shortcut
            if (ALLOWED_TWITTER_HOSTS.has(lowerHost) && cleanTargetUrl.includes('/status/')) {
              try {
                const oembedApi = `https://publish.x.com/oembed?url=${encodeURIComponent(cleanTargetUrl)}&theme=dark&omit_script=true`;
                const oembedRes = await fetch(oembedApi, {
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    'Accept': 'application/json',
                  },
                });
                if (oembedRes.ok) {
                  const oData = await oembedRes.json();
                  const snapshot = `https://s0.wp.com/mshots/v1/${encodeURIComponent(cleanTargetUrl)}?w=800&h=450`;
                  res.setHeader('Content-Type', 'application/json');
                  res.statusCode = 200;
                  res.end(JSON.stringify({
                    title: `Post by @${oData.author_name || 'user'} on X`,
                    description: oData.html ? oData.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200).trim() : 'Live interactive post on X',
                    image: snapshot,
                    candidateImages: [snapshot],
                    siteName: 'X (Twitter)',
                    favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
                    mediaType: 'web',
                  }));
                  return;
                }
              } catch {}
            }

            // E-Hentai / Mature site cookies
            let customCookies = '';
            if (
              lowerHost === 'e-hentai.org' ||
              lowerHost.endsWith('.e-hentai.org') ||
              lowerHost === 'exhentai.org' ||
              lowerHost.endsWith('.exhentai.org')
            ) {
              customCookies = 'nw=1';
            }

            // Fetch external HTML with timeout & SSRF-safe redirects
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 4500);

            try {
              const fetchRes = await safeFetchWithRedirects(cleanTargetUrl, {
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
                  const html = (await fetchRes.text()).slice(0, 1_000_000);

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
                    const safeOgImage = toSafeHttpUrl(ogImageRaw, cleanTargetUrl);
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
                      if (!raw.includes('spacer') && !raw.includes('pixel') && !raw.includes('1x1') && !raw.includes('favicon') && !raw.startsWith('data:')) {
                        const full = toSafeHttpUrl(raw, cleanTargetUrl);
                        if (full && !seen.has(full)) {
                          seen.add(full);
                          candidateImages.push(full);
                        }
                      }
                    }
                  }

                  const liveSnapshot = `https://s0.wp.com/mshots/v1/${encodeURIComponent(cleanTargetUrl)}?w=800&h=450`;
                  const chosenImage = candidateImages.length > 0 ? candidateImages[0] : liveSnapshot;
                  if (!candidateImages.includes(liveSnapshot)) {
                    candidateImages.push(liveSnapshot);
                  }

                  const siteName = getMeta(['og:site_name', 'application-name', 'publisher']) || parsedTarget.hostname.replace(/^www\./, '');
                  const favicon = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsedTarget.hostname)}&sz=64`;

                  res.setHeader('Content-Type', 'application/json');
                  res.statusCode = 200;
                  res.end(JSON.stringify({
                    title: title || parsedTarget.hostname,
                    description,
                    image: chosenImage,
                    candidateImages,
                    siteName,
                    favicon,
                    mediaType: 'web',
                  }));
                  return;
                }
              }
            } catch {
              clearTimeout(timeout);
            }

            const liveSnapshot = `https://s0.wp.com/mshots/v1/${encodeURIComponent(cleanTargetUrl)}?w=800&h=450`;
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 200;
            res.end(JSON.stringify({
              title: parsedTarget.hostname + (parsedTarget.pathname !== '/' ? parsedTarget.pathname : ''),
              description: 'Archived vault bookmark',
              image: liveSnapshot,
              candidateImages: [liveSnapshot],
              siteName: parsedTarget.hostname.replace(/^www\./, ''),
              favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsedTarget.hostname)}&sz=64`,
              mediaType: 'web',
              fallback: true,
            }));
            return;
          } catch {
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 200;
            res.end(JSON.stringify({
              title: 'Vault Link',
              description: '',
              image: `https://s0.wp.com/mshots/v1/${encodeURIComponent(targetUrl || 'https://google.com')}?w=800&h=450`,
              candidateImages: [],
              mediaType: 'web',
              fallback: true,
            }));
            return;
          }
        }

        next();
      });
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      openGraphScraperPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.ico',
          'favicon.svg',
          'favicon-48x48.png',
          'favicon-96x96.png',
          'icon-192.png',
          'icon-512.png',
          'apple-touch-icon.png',
        ],
        manifest: {
          id: '/',
          name: 'Obsidian Vault',
          short_name: 'Obsidian',
          description: 'Ultra-fast, luxury cyber-dark link and bookmark management vault with embedded media viewer, advanced fuzzy search, and OpenGraph scraper.',
          theme_color: '#090a0f',
          background_color: '#090a0f',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/favicon-48x48.png',
              sizes: '48x48',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/favicon-96x96.png',
              sizes: '96x96',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/api\/(?:pixiv-image|optimize-image).*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'optimized-images-cache',
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client'],
    },
    build: {
      target: 'esnext',
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/@supabase/')) {
              return 'vendor-supabase';
            }
            if (id.includes('node_modules/motion/') || id.includes('node_modules/framer-motion/')) {
              return 'vendor-motion';
            }
            if (id.includes('node_modules/lucide-react/')) {
              return 'vendor-icons';
            }
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
