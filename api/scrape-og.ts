/**
 * Vercel Serverless Function: /api/scrape-og
 * Provides server-side metadata and webpage image extraction with
 * nhentai v2, DLsite CDN covers, Pixiv Ajax, X oEmbed, browser headers,
 * strict URL/IP validation, and CORS headers.
 */
import dns from 'node:dns/promises';
import net from 'node:net';

const ALLOWED_TWITTER_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
]);

const MSHOTS_BLOCKED_DOMAINS = [
  'nhentai.net',
  'dlsite.com',
  'dlsite.jp',
  'e-hentai.org',
  'exhentai.org',
  'kanav.ad',
  'hanime1.me',
  'neko-hentai.net',
  'rule34video.com',
  'pengi.co',
  'civitai.com',
  'ntrnaja.com',
  'pixiv.net',
  'fantia.jp',
  'fanbox.cc',
  'ci-en.jp',
  'ci-en.dlsite.com',
  'dmm.co.jp',
  'fanza.co.jp',
  'hentaithai.net',
  'x.com',
  'twitter.com',
];

const KNOWN_HTTPS_HOSTS = [
  'dlsite.com',
  'dlsite.jp',
  'pximg.net',
  'pixiv.net',
  'twimg.com',
  'ehgt.org',
  'nhentai.net',
  'rule34video.com',
  'fantia.jp',
  'patreon.com',
  'ci-en.jp',
];

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function isMshotsBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^www\./, '');
  return MSHOTS_BLOCKED_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`));
}

function isGenericDlsitePlaceholder(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('logo_dlsite') ||
    lower.includes('summary_large_image') ||
    lower.includes('/images/common/')
  );
}

function upgradeToHttpsIfKnown(url: string): string {
  if (!url.startsWith('http://')) return url;
  try {
    const parsed = new URL(url);
    const h = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (KNOWN_HTTPS_HOSTS.some((d) => h === d || h.endsWith(`.${d}`))) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
    return url;
  } catch {
    return url;
  }
}

function getDlsiteCoverCandidates(rawUrl: string): string[] {
  const match = rawUrl.match(/dlsite\.com\/[^?#]*\/(RJ|BJ|VJ)(\d{4,10})(?:\.html|\/|\?|$)/i)
    || rawUrl.match(/product_id\/(RJ|BJ|VJ)(\d{4,10})/i);
  if (!match) return [];

  const prefix = match[1].toUpperCase() as 'RJ' | 'BJ' | 'VJ';
  const digits = match[2];
  const numeric = parseInt(digits, 10);
  if (!Number.isFinite(numeric) || numeric <= 0) return [];

  const padLen = digits.length <= 6 ? 6 : 8;
  const productId = `${prefix}${String(numeric).padStart(padLen, '0')}`;
  const bucket = `${prefix}${String(Math.ceil(numeric / 1000) * 1000).padStart(padLen, '0')}`;
  const workType = prefix === 'BJ' ? 'books' : prefix === 'VJ' ? 'professional' : 'doujin';
  const isAnnounce = /\/announce\//i.test(rawUrl);

  const workJpg = `https://img.dlsite.jp/modpub/images2/work/${workType}/${bucket}/${productId}_img_main.jpg`;
  const workWebp = `https://img.dlsite.jp/modpub/images2/work/${workType}/${bucket}/${productId}_img_main.webp`;
  const anaJpg = `https://img.dlsite.jp/modpub/images2/ana/${workType}/${bucket}/${productId}_ana_img_main.jpg`;
  const anaWebp = `https://img.dlsite.jp/modpub/images2/ana/${workType}/${bucket}/${productId}_ana_img_main.webp`;

  return isAnnounce
    ? [anaJpg, anaWebp, workJpg, workWebp]
    : [workJpg, workWebp, anaJpg, anaWebp];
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
    const cleaned = raw.trim().replace(/&amp;/gi, '&').replace(/&#38;/g, '&').replace(/&#x26;/gi, '&');
    const resolved = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return upgradeToHttpsIfKnown(resolved.toString());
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
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const targetUrl = typeof req.query?.url === 'string'
    ? req.query.url
    : req.url?.split('url=')[1]?.split('&')[0];
  if (!targetUrl || typeof targetUrl !== 'string') {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  const cleanUrl = safeDecode(targetUrl);

  let parsedTarget: URL;
  try {
    parsedTarget = await assertSafePublicUrl(cleanUrl);
  } catch {
    return res.status(403).json({ error: 'Invalid or disallowed url' });
  }

  try {
    const hostname = parsedTarget.hostname.toLowerCase().replace(/^www\./, '');
    const lowerHost = parsedTarget.hostname.toLowerCase();
    const pathname = parsedTarget.pathname;
    const lowerUrl = cleanUrl.toLowerCase();
    const canUseMshots = !isMshotsBlockedHost(hostname);
    const liveSnapshot = canUseMshots
      ? `https://s0.wp.com/mshots/v1/${encodeURIComponent(cleanUrl)}?w=800&h=450`
      : '';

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
      const safeDirect = upgradeToHttpsIfKnown(cleanUrl);
      return res.status(200).json({
        title: pathname.split('/').pop() || 'Image File',
        description: 'Direct image archive',
        image: safeDirect,
        candidateImages: [safeDirect],
        siteName: hostname,
        favicon: `${parsedTarget.origin}/favicon.ico`,
        mediaType: 'image',
      });
    }

    // 3. nhentai API v2 Shortcut
    if (hostname === 'nhentai.net' || hostname.endsWith('.nhentai.net')) {
      const nhMatch = pathname.match(/\/g\/(\d+)/i);
      if (nhMatch && nhMatch[1]) {
        const galleryId = nhMatch[1];
        try {
          const nhCtrl = new AbortController();
          const nhTimer = setTimeout(() => nhCtrl.abort(), 5000);
          const nhRes = await fetch(`https://nhentai.net/api/v2/galleries/${galleryId}`, {
            signal: nhCtrl.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              'Accept': 'application/json',
            },
          });
          clearTimeout(nhTimer);

          if (nhRes.ok) {
            const g: any = await nhRes.json();
            const rawTitle =
              g?.title?.english || g?.title?.pretty || g?.title?.japanese || `nhentai #${galleryId}`;
            const coverPath = typeof g?.cover?.path === 'string' ? g.cover.path.replace(/^\/+/, '') : '';
            const candidateImages: string[] = [];
            if (coverPath) {
              candidateImages.push(`https://t.nhentai.net/${coverPath}`);
              const normalizedPath = coverPath.replace(/\.(webp|jpg|jpeg|png)\.\1$/i, '.$1');
              candidateImages.push(`https://t3.nhentai.net/${normalizedPath}`);
              if (normalizedPath !== coverPath) {
                candidateImages.push(`https://t.nhentai.net/${normalizedPath}`);
              }
            } else if (g?.media_id) {
              candidateImages.push(`https://t.nhentai.net/galleries/${g.media_id}/cover.webp`);
              candidateImages.push(`https://t.nhentai.net/galleries/${g.media_id}/cover.jpg`);
              candidateImages.push(`https://t3.nhentai.net/galleries/${g.media_id}/cover.jpg`);
            }
            const uniqueImgs = Array.from(new Set(candidateImages));
            const tagList = Array.isArray(g?.tags)
              ? g.tags.slice(0, 8).map((t: any) => t?.name).filter(Boolean)
              : [];
            const numPages = Number(g?.num_pages || 0);
            const descParts: string[] = [];
            if (numPages > 0) descParts.push(`${numPages} pages`);
            if (tagList.length > 0) descParts.push(tagList.join(', '));

            res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
            return res.status(200).json({
              title: rawTitle,
              description: descParts.join(' • ') || `nhentai gallery #${galleryId}`,
              image: uniqueImgs[0] || '',
              candidateImages: uniqueImgs,
              siteName: 'nhentai',
              favicon: 'https://www.google.com/s2/favicons?domain=nhentai.net&sz=64',
              mediaType: 'web',
            });
          }
        } catch {}
      }
    }

    // 4. Pixiv Artwork Shortcut
    if (hostname === 'pixiv.net' || hostname.endsWith('.pixiv.net')) {
      const pixivMatch = cleanUrl.match(/artworks\/(\d+)/i) || cleanUrl.match(/[?&]illust_id=(\d+)/i);
      if (pixivMatch && pixivMatch[1]) {
        const illustId = pixivMatch[1];
        const decorateUrl = `https://embed.pixiv.net/decorate.php?illust_id=${illustId}`;
        try {
          const pixivRes = await fetch(`https://www.pixiv.net/ajax/illust/${illustId}`, {
            headers: {
              'Referer': `https://www.pixiv.net/artworks/${illustId}`,
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              'Accept': 'application/json',
            },
          });
          if (pixivRes.ok) {
            const data: any = await pixivRes.json();
            const b = data?.body;
            if (b) {
              const regularImg = b.urls?.regular
                ? `/api/pixiv-image?url=${encodeURIComponent(b.urls.regular)}`
                : decorateUrl;
              const pageCount = Math.min(Math.max(Number(b.pageCount) || 1, 1), 10);
              const candidateImages: string[] = [];
              for (let i = 0; i < pageCount; i++) {
                const pUrl = b.urls?.regular?.replace('_p0_', `_p${i}_`);
                if (pUrl) candidateImages.push(`/api/pixiv-image?url=${encodeURIComponent(pUrl)}`);
              }
              if (!candidateImages.includes(decorateUrl)) candidateImages.push(decorateUrl);

              return res.status(200).json({
                title: `${b.title} - ${b.userName}`,
                description: `Pixiv illustration by ${b.userName} (${Number(b.pageCount) || 1} page${(Number(b.pageCount) || 1) > 1 ? 's' : ''})`,
                image: regularImg,
                candidateImages,
                siteName: `Pixiv (${b.userName})`,
                favicon: 'https://www.pixiv.net/favicon.ico',
                mediaType: 'image',
              });
            }
          }
        } catch {}

        return res.status(200).json({
          title: `Pixiv Artwork #${illustId}`,
          description: 'Pixiv illustration',
          image: decorateUrl,
          candidateImages: [decorateUrl],
          siteName: 'Pixiv',
          favicon: 'https://www.pixiv.net/favicon.ico',
          mediaType: 'image',
        });
      }
    }

    // 5. Twitter / X Status & Profile Shortcut
    if (ALLOWED_TWITTER_HOSTS.has(lowerHost)) {
      const X_RESERVED = new Set([
        'home', 'explore', 'notifications', 'messages', 'i', 'hashtag',
        'search', 'intent', 'settings', 'compose', 'login', 'signup', 'share', 'tos', 'privacy',
      ]);
      const DEFAULT_X_OG = 'https://abs.twimg.com/x-web/assets/og/default-og.a2e144f0cf66.jpg';
      const statusMatch = pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})/i);

      if (statusMatch) {
        const handle = statusMatch[1];
        const statusId = statusMatch[2];
        const unavatarUrl = `https://unavatar.io/x/${encodeURIComponent(handle)}?fallback=false`;
        const candidateImages: string[] = [];
        const addImg = (u?: string | null) => {
          const safe = u ? toSafeHttpUrl(u) : null;
          if (safe && !candidateImages.includes(safe)) candidateImages.push(safe);
        };
        let title = `Post by @${handle} on X`;
        let description = `Post on X by @${handle}`;

        // 5a. Try vxtwitter API (fast, returns real video thumbs + photo URLs)
        try {
          const vxCtrl = new AbortController();
          const vxTimer = setTimeout(() => vxCtrl.abort(), 4500);
          const vxRes = await fetch(`https://api.vxtwitter.com/${handle}/status/${statusId}`, {
            signal: vxCtrl.signal,
            headers: {
              'User-Agent': 'ObsidianVault/1.0',
              'Accept': 'application/json',
            },
          });
          clearTimeout(vxTimer);
          if (vxRes.ok) {
            const vx: any = await vxRes.json();
            if (vx?.user_name || vx?.user_screen_name) {
              title = `${vx.user_name || handle} (@${vx.user_screen_name || handle}) on X`;
            }
            if (typeof vx?.text === 'string' && vx.text.trim()) {
              description = vx.text.trim().slice(0, 280);
            }
            if (Array.isArray(vx?.media_extended)) {
              for (const m of vx.media_extended) {
                if (m?.type === 'image' && m?.url) addImg(m.url);
                if (m?.thumbnail_url) addImg(m.thumbnail_url);
              }
            }
            if (Array.isArray(vx?.mediaURLs)) {
              for (const u of vx.mediaURLs) {
                if (typeof u === 'string' && /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(u)) addImg(u);
              }
            }
            if (vx?.user_profile_image_url) {
              addImg(String(vx.user_profile_image_url).replace(/_normal(\.[a-z0-9]+)$/i, '_400x400$1'));
              addImg(String(vx.user_profile_image_url));
            }
          }
        } catch {}

        // 5b. Fallback to fxtwitter API if vxtwitter returned no media
        if (candidateImages.length === 0) {
          try {
            const fxCtrl = new AbortController();
            const fxTimer = setTimeout(() => fxCtrl.abort(), 4500);
            const fxRes = await fetch(`https://api.fxtwitter.com/${handle}/status/${statusId}`, {
              signal: fxCtrl.signal,
              headers: {
                'User-Agent': 'ObsidianVault/1.0',
                'Accept': 'application/json',
              },
            });
            clearTimeout(fxTimer);
            if (fxRes.ok) {
              const fx: any = await fxRes.json();
              const tw = fx?.tweet;
              if (tw?.author?.name) title = `${tw.author.name} (@${tw.author.screen_name || handle}) on X`;
              if (typeof tw?.text === 'string' && tw.text.trim()) description = tw.text.trim().slice(0, 280);
              if (Array.isArray(tw?.media?.photos)) {
                for (const p of tw.media.photos) if (p?.url) addImg(p.url);
              }
              if (Array.isArray(tw?.media?.videos)) {
                for (const v of tw.media.videos) if (v?.thumbnail_url) addImg(v.thumbnail_url);
              }
              if (tw?.author?.avatar_url) {
                addImg(String(tw.author.avatar_url).replace(/_normal(\.[a-z0-9]+)$/i, '_400x400$1'));
              }
            }
          } catch {}
        }

        // 5c. Always append unavatar and default-og as reliable final fallbacks
        addImg(unavatarUrl);
        addImg(DEFAULT_X_OG);

        res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
        return res.status(200).json({
          title,
          description,
          image: candidateImages[0] || DEFAULT_X_OG,
          candidateImages,
          siteName: 'X (Twitter)',
          favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
          mediaType: 'web',
        });
      }

      // Profile or /media page: x.com/{handle}
      const parts = pathname.split('/').filter(Boolean);
      const rawHandle = parts[0]?.replace(/^@/, '') || '';
      if (rawHandle && !X_RESERVED.has(rawHandle.toLowerCase()) && /^[A-Za-z0-9_]{1,15}$/.test(rawHandle)) {
        const unavatarUrl = `https://unavatar.io/x/${encodeURIComponent(rawHandle)}?fallback=false`;
        const candidateImages: string[] = [];
        const addImg = (u?: string | null) => {
          const safe = u ? toSafeHttpUrl(u) : null;
          if (safe && !candidateImages.includes(safe)) candidateImages.push(safe);
        };
        let title = `@${rawHandle} on X`;
        let description = `Profile and media archive for @${rawHandle} on X`;

        // Try fetching X profile OG tags briefly; keep real pbs.twimg.com images ahead of default-og
        try {
          const pCtrl = new AbortController();
          const pTimer = setTimeout(() => pCtrl.abort(), 3000);
          const pRes = await fetch(`https://x.com/${rawHandle}`, {
            signal: pCtrl.signal,
            headers: {
              'User-Agent': 'Twitterbot/1.0',
              'Accept': 'text/html',
            },
          });
          clearTimeout(pTimer);
          if (pRes.ok) {
            const htmlText = (await pRes.text()).slice(0, 250_000);
            const ogTitle = htmlText.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i);
            const ogDesc = htmlText.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i);
            const ogImg = htmlText.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']*)["']/i);
            if (ogTitle?.[1]?.trim()) title = ogTitle[1].trim();
            if (ogDesc?.[1]?.trim()) description = ogDesc[1].trim();
            const foundImg = ogImg?.[1]?.trim() || '';
            if (foundImg && !foundImg.toLowerCase().includes('default-og')) {
              addImg(foundImg);
            }
          }
        } catch {}

        addImg(unavatarUrl);
        addImg(DEFAULT_X_OG);

        res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
        return res.status(200).json({
          title,
          description,
          image: candidateImages[0] || unavatarUrl,
          candidateImages,
          siteName: 'X (Twitter)',
          favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
          mediaType: 'web',
        });
      }
    }

    // 6. DLsite cover candidates (computed directly from RJ/BJ/VJ product ID)
    const dlsiteCovers = hostname.includes('dlsite.com') ? getDlsiteCoverCandidates(cleanUrl) : [];

    // 7. E-Hentai / ExHentai cookies
    let customCookies = '';
    if (
      hostname === 'e-hentai.org' ||
      hostname.endsWith('.e-hentai.org') ||
      hostname === 'exhentai.org' ||
      hostname.endsWith('.exhentai.org')
    ) {
      customCookies = 'nw=1';
    }

    // 8. Fetch External Webpage with Realistic Browser Headers & safe redirects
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
      const pushCandidate = (u?: string | null) => {
        if (!u || seen.has(u)) return;
        seen.add(u);
        candidateImages.push(u);
      };

      // Prioritize real DLsite product covers ahead of generic logo/summary images
      if (dlsiteCovers.length > 0) {
        dlsiteCovers.forEach(pushCandidate);
      }

      if (ogImageRaw) {
        const safeOgImage = toSafeHttpUrl(ogImageRaw, cleanUrl);
        if (safeOgImage && !(dlsiteCovers.length > 0 && isGenericDlsitePlaceholder(safeOgImage))) {
          pushCandidate(safeOgImage);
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
            !raw.startsWith('data:') &&
            !(dlsiteCovers.length > 0 && isGenericDlsitePlaceholder(raw))
          ) {
            const full = toSafeHttpUrl(raw, cleanUrl);
            if (full) pushCandidate(full);
          }
        }
      }

      if (liveSnapshot && candidateImages.length === 0) {
        pushCandidate(liveSnapshot);
      } else if (liveSnapshot) {
        pushCandidate(liveSnapshot);
      }

      const siteName = getMeta(['og:site_name', 'application-name', 'publisher']) || hostname;
      const favicon = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`;

      return res.status(200).json({
        title: title || hostname,
        description,
        image: candidateImages[0] || '',
        candidateImages,
        siteName,
        favicon,
        mediaType: 'web',
      });
    }

    // Fallback when target HTML couldn't be fetched: still return real DLsite covers!
    const fallbackImages = dlsiteCovers.length > 0
      ? dlsiteCovers
      : (liveSnapshot ? [liveSnapshot] : []);

    return res.status(200).json({
      title: hostname,
      description: 'Archived vault bookmark',
      image: fallbackImages[0] || '',
      candidateImages: fallbackImages,
      siteName: hostname,
      favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`,
      mediaType: 'web',
      fallback: dlsiteCovers.length === 0,
    });
  } catch {
    return res.status(200).json({
      title: 'Vault Link',
      description: '',
      image: '',
      candidateImages: [],
      mediaType: 'web',
      fallback: true,
    });
  }
}
