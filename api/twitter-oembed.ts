/**
 * Vercel Serverless Function: /api/twitter-oembed
 * Proxies X/Twitter oEmbed requests with strict HTTPS host validation.
 */

const ALLOWED_TWITTER_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
]);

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

  const tweetUrl = typeof req.query?.url === 'string' ? req.query.url.trim() : '';
  if (!tweetUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  let parsedTweet: URL;
  try {
    parsedTweet = new URL(tweetUrl);
  } catch {
    return res.status(400).json({ error: 'Invalid url parameter' });
  }

  if (
    parsedTweet.protocol !== 'https:' ||
    !ALLOWED_TWITTER_HOSTS.has(parsedTweet.hostname.toLowerCase())
  ) {
    return res.status(403).json({ error: 'Only X/Twitter HTTPS URLs are allowed' });
  }

  try {
    const oembedApi = `https://publish.x.com/oembed?url=${encodeURIComponent(parsedTweet.toString())}&theme=dark&align=center&dnt=true&omit_script=true`;
    const oembedRes = await fetch(oembedApi, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'application/json',
      },
    });

    if (!oembedRes.ok) {
      return res.status(oembedRes.status).json({ error: 'Failed to fetch tweet oEmbed from X' });
    }

    const oembedJson = await oembedRes.json();
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=7200');
    return res.status(200).json(oembedJson);
  } catch {
    return res.status(502).json({ error: 'Server error fetching tweet oEmbed' });
  }
}
