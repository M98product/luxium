// Fallback proxy to the Hyperliquid info API (used only if the browser cannot call it directly).
const ALLOWED = new Set(['metaAndAssetCtxs', 'candleSnapshot', 'clearinghouseState', 'spotClearinghouseState', 'openOrders', 'maxBuilderFee', 'l2Book']);

export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return new Response('Bad JSON', { status: 400 }); }
  if (!body || !ALLOWED.has(body.type)) return new Response('Request type not allowed', { status: 400 });
  const r = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return new Response(await r.text(), {
    status: r.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 's-maxage=2, stale-while-revalidate=5' },
  });
}
