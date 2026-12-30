/**
 * Vercel Serverless Function: /api/pixiv-info
 * Fetches Pixiv artwork metadata and returns proxied page URLs.
 */

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let illustId = typeof req.query?.id === 'string' ? req.query.id.trim() : '';
  const inputUrl = typeof req.query?.url === 'string' ? req.query.url.trim() : '';

  if (!illustId && inputUrl) {
    const m1 = inputUrl.match(/artworks\/(\d+)/i);
    const m2 = inputUrl.match(/[?&]illust_id=(\d+)/i);
    illustId = m1 ? m1[1] : (m2 ? m2[1] : '');
  }

  if (!illustId || !/^\d{1,20}$/.test(illustId)) {
    return res.status(400).json({ error: 'Invalid Pixiv illust id or url' });
  }

  try {
    const ajaxUrl = `https://www.pixiv.net/ajax/illust/${illustId}`;
    const pixivRes = await fetch(ajaxUrl, {
      headers: {
        'Referer': `https://www.pixiv.net/artworks/${illustId}`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'application/json',
      },
    });

    if (!pixivRes.ok) {
      return res.status(pixivRes.status).json({ error: 'Failed to fetch Pixiv artwork info' });
    }

    const rawJson: any = await pixivRes.json();
    const b = rawJson?.body;
    if (!b) {
      return res.status(404).json({ error: 'Pixiv artwork not found' });
    }

    const pageCount = Math.min(Math.max(Number(b.pageCount) || 1, 1), 200);
    const regularTemplate = typeof b.urls?.regular === 'string' ? b.urls.regular : '';
    const originalTemplate = typeof b.urls?.original === 'string' ? b.urls.original : '';

    const pages: Array<{
      index: number;
      regular: string;
      original: string;
      proxiedRegular: string;
      proxiedOriginal: string;
    }> = [];

    for (let i = 0; i < pageCount; i++) {
      const regularUrl = regularTemplate ? regularTemplate.replace('_p0_', `_p${i}_`) : '';
      const originalUrl = originalTemplate ? originalTemplate.replace('_p0.', `_p${i}.`) : '';
      pages.push({
        index: i,
        regular: regularUrl,
        original: originalUrl,
        proxiedRegular: regularUrl ? `/api/pixiv-image?url=${encodeURIComponent(regularUrl)}` : '',
        proxiedOriginal: originalUrl ? `/api/pixiv-image?url=${encodeURIComponent(originalUrl)}` : '',
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
    return res.status(200).json({
      id: illustId,
      title: b.title || `Pixiv #${illustId}`,
      description: b.description || '',
      userName: b.userName || 'Unknown Artist',
      userId: /^\d+$/.test(String(b.userId || '')) ? String(b.userId) : '',
      userAvatar: typeof b.profileImageUrl === 'string' && b.profileImageUrl
        ? `/api/pixiv-image?url=${encodeURIComponent(b.profileImageUrl)}`
        : '',
      tags: Array.isArray(b.tags?.tags) ? b.tags.tags.map((t: any) => t?.tag).filter(Boolean) : [],
      pageCount,
      width: b.width,
      height: b.height,
      createDate: b.createDate,
      pages,
      thumbnailUrl: pages[0]?.proxiedRegular || `https://embed.pixiv.net/decorate.php?illust_id=${illustId}`,
      decorateUrl: `https://embed.pixiv.net/decorate.php?illust_id=${illustId}`,
      rawRegularUrl: regularTemplate,
      rawOriginalUrl: originalTemplate,
    });
  } catch {
    return res.status(502).json({ error: 'Server error fetching Pixiv artwork' });
  }
}
