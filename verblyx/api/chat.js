// Verblyx AI desk — Vercel Function.
// Streams a Groq answer, grounded on a fresh Hyperliquid snapshot fetched server-side.
// Env: GROQ_API_KEY (required), GROQ_MODEL (optional), CHAT_DAILY_LIMIT (optional, default 20),
//      UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_URL + KV_REST_API_TOKEN) for a reliable per-user limit.

const HL = 'https://api.hyperliquid.xyz/info';
const GROQ = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const FALLBACK_MODEL = 'openai/gpt-oss-20b';
const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'];

async function hl(body) {
  const r = await fetch(HL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Hyperliquid ' + r.status);
  return r.json();
}

const num = (v) => (v == null || v === '' ? NaN : Number(v));
const r2 = (v, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);

function summarize(candles) {
  const c = candles.map((k) => ({ t: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v }));
  if (!c.length) return null;
  const closes = c.map((k) => k.c);
  const rets = closes.slice(1).map((x, i) => Math.log(x / closes[i]));
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length || 1));
  const ema = (n) => closes.reduce((e, x, i) => (i === 0 ? x : x * (2 / (n + 1)) + e * (1 - 2 / (n + 1))), closes[0]);
  const hi = Math.max(...c.map((k) => k.h)), lo = Math.min(...c.map((k) => k.l)), last = closes[closes.length - 1];
  return {
    candles: c.length, first: closes[0], last, high: hi, low: lo,
    changePct: r2((last / closes[0] - 1) * 100),
    positionInRangePct: r2(((last - lo) / (hi - lo || 1)) * 100, 0),
    ema9: r2(ema(9), 6), ema21: r2(ema(21), 6),
    stdevPerCandlePct: r2(sd * 100, 3),
    lastCandles: c.slice(-8).map((k) => [new Date(k.t).toISOString().slice(5, 16), k.o, k.h, k.l, k.c]),
  };
}

async function marketContext(coin, interval) {
  const now = Date.now();
  const [[meta, ctxs], h1, tf] = await Promise.all([
    hl({ type: 'metaAndAssetCtxs' }),
    hl({ type: 'candleSnapshot', req: { coin, interval: '1h', startTime: now - 48 * 3600e3, endTime: now } }),
    interval !== '1h'
      ? hl({ type: 'candleSnapshot', req: { coin, interval, startTime: now - 60 * { '1m': 6e4, '5m': 3e5, '15m': 9e5, '4h': 144e5, '1d': 864e5 }[interval], endTime: now } })
      : Promise.resolve(null),
  ]);
  const all = meta.universe.map((u, i) => ({ u, c: ctxs[i] })).filter((x) => !x.u.isDelisted && x.c);
  const row = (x) => {
    const p = num(x.c.markPx), prev = num(x.c.prevDayPx);
    return {
      coin: x.u.name, mark: p, change24hPct: r2((p / prev - 1) * 100), fundingHourlyPct: r2(num(x.c.funding) * 100, 5),
      volume24hUsd: Math.round(num(x.c.dayNtlVlm)), openInterestUsd: Math.round(num(x.c.openInterest) * p),
      oraclePx: num(x.c.oraclePx), premiumPct: r2(num(x.c.premium) * 100, 4), maxLeverage: x.u.maxLeverage,
    };
  };
  const me = all.find((x) => x.u.name === coin);
  const top = all.map(row).sort((a, b) => b.volume24hUsd - a.volume24hUsd).slice(0, 30);
  const byFunding = [...top].sort((a, b) => b.fundingHourlyPct - a.fundingHourlyPct);
  return {
    asOf: new Date(now).toISOString(),
    market: me ? row(me) : null,
    last48h_1h: summarize(h1 || []),
    chartInterval: interval,
    recent_chartInterval: tf ? summarize(tf) : null,
    topByVolume: top.slice(0, 10).map((m) => ({ coin: m.coin, mark: m.mark, change24hPct: m.change24hPct, fundingHourlyPct: m.fundingHourlyPct })),
    highestFundingTop30: byFunding.slice(0, 4).map((m) => [m.coin, m.fundingHourlyPct]),
    lowestFundingTop30: byFunding.slice(-4).map((m) => [m.coin, m.fundingHourlyPct]),
  };
}

const SYSTEM = `You are Verblyx AI, the trading desk assistant inside Verblyx, a conviction market for Hyperliquid perpetuals.
Verblyx rules: each position is an isolated perp with a hard floor (max loss = margin) and a conviction lock of 1-30 days.
Conviction score = margin × (1 + 2·ln(1+days)/ln(31)). Closing before the lock ends costs a doubt fee = margin × 8% × (days left / days locked), paid to traders still locked. Being stopped at the floor costs no doubt fee.

How to answer:
- Answer in the user's language (French if they write French).
- Ground every claim in the LIVE DATA block below; quote real numbers (price, levels, funding, OI, % moves). Never invent data you were not given. If data is missing, say so.
- Be concrete and short: a direct read, then 2-5 bullet tips (levels to watch, invalidation, funding/crowding, sizing vs. floor distance, a sensible lock length).
- Funding is hourly: positive means longs pay shorts. Annualized ≈ hourly × 24 × 365.
- When the user's ticket is given, check whether the floor sits inside normal noise (compare floor distance with recent ranges and per-candle volatility) and suggest leverage/lock tweaks.
- Only Hyperliquid perps exist here. Do not suggest other venues.
- These are tips, not financial advice: no guarantees, no "sure win". Mention risk briefly, without lecturing. Max ~180 words unless asked for more.`;

/* ---- per-user daily limit ---- */
const LIMIT = Math.max(1, parseInt(process.env.CHAT_DAILY_LIMIT || '20', 10));
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const mem = globalThis.__vbxQuota || (globalThis.__vbxQuota = new Map()); // fallback: per server instance only

async function hit(id) {
  const key = `vbx:chat:${new Date().toISOString().slice(0, 10)}:${id}`;
  if (REDIS_URL && REDIS_TOKEN) {
    const r = await fetch(`${REDIS_URL}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['INCR', key], ['EXPIRE', key, 90000]]),
    });
    const j = await r.json();
    return Number(j[0].result);
  }
  const n = (mem.get(key) || 0) + 1;
  mem.set(key, n);
  if (mem.size > 5000) mem.clear();
  return n;
}
async function checkQuota(request, user) {
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || request.headers.get('x-real-ip') || 'anon';
  const ids = ['ip:' + ip];
  if (/^0x[0-9a-fA-F]{40}$/.test(user || '')) ids.push('w:' + user.toLowerCase());
  const counts = await Promise.all(ids.map(hit));
  const used = Math.max(...counts);
  return { ok: used <= LIMIT, remaining: Math.max(0, LIMIT - used) };
}

export async function POST(request) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return new Response('GROQ_API_KEY is not set on the server.', { status: 500 });

  let body;
  try { body = await request.json(); } catch { return new Response('Bad JSON', { status: 400 }); }

  let quota = { ok: true, remaining: LIMIT };
  try { quota = await checkQuota(request, body.user); } catch { /* limiter down: let the question through */ }
  const qh = { 'X-Chat-Limit': String(LIMIT), 'X-Chat-Remaining': String(quota.remaining) };
  if (!quota.ok) return new Response(`Daily limit reached (${LIMIT} questions). It resets at midnight UTC.`, { status: 429, headers: qh });

  const coin = String(body.coin || 'BTC').replace(/[^A-Za-z0-9:]/g, '').slice(0, 24) || 'BTC';
  const interval = INTERVALS.includes(body.interval) ? body.interval : '15m';
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 3000) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') return new Response('No question', { status: 400 });

  let live;
  try { live = await marketContext(coin, interval); } catch (e) { live = { error: 'Hyperliquid data unavailable: ' + e.message }; }
  const clamp = (o) => JSON.stringify(o ?? null).slice(0, 3000);
  const ctx = `LIVE DATA (Hyperliquid, fetched just now)\n${JSON.stringify(live)}\n\nUSER TICKET (not yet sent)\n${clamp(body.ticket)}\n\nUSER OPEN POSITIONS (real, on Hyperliquid)\n${clamp(body.positions)}`;

  const call = (model) => fetch(GROQ, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      max_completion_tokens: 1500,
      stream: true,
      temperature: 0.4,
      // gpt-oss models think before answering; keep it short so replies stay fast
      ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
      messages: [{ role: 'system', content: SYSTEM }, { role: 'system', content: ctx }, ...messages],
    }),
  });
  const wanted = process.env.GROQ_MODEL || DEFAULT_MODEL;
  let upstream = await call(wanted);
  // model retired or not available on this key: fall back to a model Groq keeps on the free tier
  if (upstream.status === 404 && wanted !== FALLBACK_MODEL) upstream = await call(FALLBACK_MODEL);
  if (!upstream.ok || !upstream.body) {
    const t = await upstream.text().catch(() => '');
    return new Response(upstream.status === 429 ? 'The free AI tier is busy right now, try again in a minute.' : `Groq error ${upstream.status}: ${t.slice(0, 300)}`, { status: 502, headers: qh });
  }

  // Turn Groq's SSE stream into a plain text stream for the browser.
  const enc = new TextEncoder(), dec = new TextDecoder();
  let buf = '';
  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') continue;
            try {
              const piece = JSON.parse(data).choices?.[0]?.delta?.content;
              if (piece) controller.enqueue(enc.encode(piece));
            } catch { /* partial or keep-alive line */ }
          }
        }
      } catch (e) {
        controller.enqueue(enc.encode('\n\n(stream interrupted)'));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...qh } });
}
