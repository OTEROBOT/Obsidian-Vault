/**
 * Helper utilities for media detection, HTTPS upgrades, DLsite/Pixiv/nhentai
 * cover resolution, and ordered fallback candidate lists.
 */

export const MSHOTS_BLOCKED_DOMAINS = [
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
];

const KNOWN_HTTPS_IMAGE_HOSTS = [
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
  'hentaithai.net',
];

export const isTwitterOrX = (url: string): boolean => {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return host === 'x.com' || host === 'twitter.com' || host === 't.co' || host.endsWith('.x.com') || host.endsWith('.twitter.com');
  } catch {
    return false;
  }
};

export const getTwitterStatusId = (url: string): string | null => {
  if (!url) return null;
  try {
    const match = url.match(/(?:twitter\.com|x\.com)\/[^/]+\/status\/(\d+)/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
};

export const getTwitterHandle = (url: string): string | null => {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length > 0 && !['home', 'explore', 'notifications', 'messages', 'i', 'hashtag', 'search'].includes(parts[0].toLowerCase())) {
      return `@${parts[0]}`;
    }
    return null;
  } catch {
    return null;
  }
};

export const isPixiv = (url: string): boolean => {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return host === 'pixiv.net' || host.endsWith('.pixiv.net') || host === 'i.pximg.net' || host.endsWith('.pximg.net');
  } catch {
    return false;
  }
};

export const getPixivIllustId = (url: string): string | null => {
  if (!url) return null;
  try {
    const artworkMatch = url.match(/artworks\/(\d+)/i);
    if (artworkMatch) return artworkMatch[1];

    const paramMatch = url.match(/[?&]illust_id=(\d+)/i);
    if (paramMatch) return paramMatch[1];

    const decorateMatch = url.match(/decorate\.php\?illust_id=(\d+)/i);
    if (decorateMatch) return decorateMatch[1];

    return null;
  } catch {
    return null;
  }
};

export const getNhentaiGalleryId = (url: string): string | null => {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'nhentai.net' && !host.endsWith('.nhentai.net')) return null;
    const match = parsed.pathname.match(/\/g\/(\d+)/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
};

export const isMshotsBlockedDomain = (url: string): boolean => {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return MSHOTS_BLOCKED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
};

export const isMshotsUrl = (url: string | null | undefined): boolean => {
  return Boolean(url && url.includes('s0.wp.com/mshots/v1/'));
};

export const isGenericDlsitePlaceholder = (url: string | null | undefined): boolean => {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes('logo_dlsite') ||
    lower.includes('summary_large_image') ||
    lower.includes('/images/common/')
  );
};

export const upgradeInsecureThumbnailUrl = (url: string | null | undefined): string => {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed.startsWith('http://')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (KNOWN_HTTPS_IMAGE_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
    return trimmed;
  } catch {
    return trimmed;
  }
};

export interface DlsiteWorkInfo {
  productId: string;
  prefix: 'RJ' | 'BJ' | 'VJ';
  folder: string;
  workType: 'doujin' | 'books' | 'professional';
  isAnnounce: boolean;
}

export const getDlsiteWorkInfo = (url: string | null | undefined): DlsiteWorkInfo | null => {
  if (!url) return null;
  const match = url.match(/dlsite\.com\/[^?#]*\/(RJ|BJ|VJ)(\d{4,10})(?:\.html|\/|\?|$)/i)
    || url.match(/product_id\/(RJ|BJ|VJ)(\d{4,10})/i);
  if (!match) return null;

  const prefix = match[1].toUpperCase() as 'RJ' | 'BJ' | 'VJ';
  const digits = match[2];
  const numeric = parseInt(digits, 10);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;

  const padLen = digits.length <= 6 ? 6 : 8;
  const paddedId = String(numeric).padStart(padLen, '0');
  const bucketNum = Math.ceil(numeric / 1000) * 1000;
  const bucketStr = String(bucketNum).padStart(padLen, '0');

  const workType =
    prefix === 'BJ' ? 'books' : prefix === 'VJ' ? 'professional' : 'doujin';
  const isAnnounce = /\/announce\//i.test(url);

  return {
    productId: `${prefix}${paddedId}`,
    prefix,
    folder: `${prefix}${bucketStr}`,
    workType,
    isAnnounce,
  };
};

export const getDlsiteCoverCandidates = (url: string | null | undefined): string[] => {
  const info = getDlsiteWorkInfo(url);
  if (!info) return [];
  const { productId, folder, workType, isAnnounce } = info;

  const workJpg = `https://img.dlsite.jp/modpub/images2/work/${workType}/${folder}/${productId}_img_main.jpg`;
  const workWebp = `https://img.dlsite.jp/modpub/images2/work/${workType}/${folder}/${productId}_img_main.webp`;
  const anaJpg = `https://img.dlsite.jp/modpub/images2/ana/${workType}/${folder}/${productId}_ana_img_main.jpg`;
  const anaWebp = `https://img.dlsite.jp/modpub/images2/ana/${workType}/${folder}/${productId}_ana_img_main.webp`;

  return isAnnounce
    ? [anaJpg, anaWebp, workJpg, workWebp]
    : [workJpg, workWebp, anaJpg, anaWebp];
};

/**
 * Ensures Pixiv images from pximg.net pass through our backend proxy
 * with proper Referer headers, preventing 403 Forbidden errors.
 */
export const getSafeImageUrl = (url: string | null | undefined): string => {
  if (!url) return '';
  const trimmed = upgradeInsecureThumbnailUrl(url);

  if (trimmed.startsWith('/api/pixiv-image')) {
    return trimmed;
  }

  if (trimmed.includes('pximg.net')) {
    return `/api/pixiv-image?url=${encodeURIComponent(trimmed)}`;
  }

  const illustId = getPixivIllustId(trimmed);
  if (illustId && !trimmed.match(/\.(jpg|jpeg|png|gif|webp)$/i)) {
    return `https://embed.pixiv.net/decorate.php?illust_id=${illustId}`;
  }

  return trimmed;
};

export interface ThumbnailCandidates {
  primary: string;
  fallbacks: string[];
}

/**
 * Resolves the best ordered thumbnail + fallback list for any Vault item
 * without mutating stored database records.
 */
export const getCardThumbnailCandidates = (
  itemUrl: string | null | undefined,
  thumbnailUrl: string | null | undefined
): ThumbnailCandidates => {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (u?: string | null) => {
    const clean = (u || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    candidates.push(clean);
  };

  const upgradedThumb = upgradeInsecureThumbnailUrl(thumbnailUrl);
  const safeStoredThumb = getSafeImageUrl(upgradedThumb);
  const targetUrl = (itemUrl || '').trim();
  const isStoredWeak =
    !safeStoredThumb ||
    isGenericDlsitePlaceholder(safeStoredThumb) ||
    (isMshotsUrl(safeStoredThumb) && isMshotsBlockedDomain(targetUrl));

  // 1. DLsite product pages: prefer real high-res img.dlsite.jp covers
  const dlsiteCovers = getDlsiteCoverCandidates(targetUrl);
  if (dlsiteCovers.length > 0 && isStoredWeak) {
    dlsiteCovers.forEach(add);
  }

  // 2. Stored thumbnail (unless it's a known broken mshots URL or DLsite logo)
  if (safeStoredThumb && !isStoredWeak) {
    add(safeStoredThumb);
  }

  // 3. DLsite covers as fallback even if a non-empty thumbnail was stored
  if (dlsiteCovers.length > 0) {
    dlsiteCovers.forEach(add);
  }

  // 4. Pixiv artwork fallback: embed.pixiv.net works directly even without /api/pixiv-image
  const pixivId = getPixivIllustId(targetUrl) || getPixivIllustId(upgradedThumb);
  if (pixivId) {
    add(`https://embed.pixiv.net/decorate.php?illust_id=${pixivId}`);
  }

  // 5. YouTube direct thumbnail fallback
  const ytMatch = targetUrl.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
  if (ytMatch && ytMatch[1]) {
    add(`https://img.youtube.com/vi/${ytMatch[1]}/hqdefault.jpg`);
  }

  // 6. mshots ONLY for domains that don't return HTTP 403
  if (targetUrl && targetUrl.startsWith('http') && !isMshotsBlockedDomain(targetUrl)) {
    add(`https://s0.wp.com/mshots/v1/${encodeURIComponent(targetUrl)}?w=800&h=450`);
  }

  // 7. Keep the original stored thumbnail at the very end if we haven't tried it yet
  if (safeStoredThumb && !isGenericDlsitePlaceholder(safeStoredThumb) && !isMshotsUrl(safeStoredThumb)) {
    add(safeStoredThumb);
  }

  const [primary = '', ...fallbacks] = candidates;
  return { primary, fallbacks };
};
