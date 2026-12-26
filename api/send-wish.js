
// Vercel serverless function: POST /api/send-wish  { "wish": "..." }
const MAX = 1000, WINDOW = 10 * 60 * 1000, LIMIT = 5, GAP = 15 * 1000;
const hits = new Map(); // best-effort, per server instance; nothing about the wish is stored

function reply(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return reply(res, 405, { ok: false, error: 'method_not_allowed' });
  }
  // browsers on other websites are refused
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch (e) {}
    if (host !== req.headers.host) return reply(res, 403, { ok: false, error: 'forbidden' });
  }
  if (!String(req.headers['content-type'] || '').includes('application/json'))
    return reply(res, 415, { ok: false, error: 'bad_request' });

  let wish;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    wish = body && body.wish;
  } catch (e) {
    return reply(res, 400, { ok: false, error: 'bad_request' });
  }
  if (typeof wish !== 'string' || !wish.trim()) return reply(res, 400, { ok: false, error: 'empty' });
  if (wish.length > MAX) return reply(res, 400, { ok: false, error: 'too_long' });

  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return reply(res, 500, { ok: false, error: 'not_configured' });

  const ip = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < WINDOW);
  if (list.length >= LIMIT || (list.length && now - list[list.length - 1] < GAP))
    return reply(res, 429, { ok: false, error: 'rate_limited' });
  list.push(now);
  hits.set(ip, list);

  const when = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: 'Asia/Gaza', dateStyle: 'full', timeStyle: 'short'
  }).format(new Date(now));
  const text = `🌟 أمنية جديدة من جميلة!\n\n💫 الأمنية:\n${wish}\n\n📅 وقت الإرسال:\n${when}`;

  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text }),
      signal: AbortSignal.timeout(8000)
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || !data || !data.ok) {
      console.error('Telegram error', r.status, data && data.description);
      list.pop(); // a failed send does not count, so she can retry
      return reply(res, 502, { ok: false, error: 'telegram_failed' });
    }
  } catch (e) {
    console.error('Telegram request failed', e.name); // never log the URL: it holds the token
    list.pop();
    return reply(res, 502, { ok: false, error: 'telegram_failed' });
  }
  return reply(res, 200, { ok: true });
};
