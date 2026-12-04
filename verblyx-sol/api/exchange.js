// Fallback relay to the Hyperliquid exchange endpoint, used only if the browser cannot reach it directly.
// It forwards the already-signed request untouched; no key lives on the server.
export async function POST(request) {
  const body = await request.text();
  if (body.length > 20000) return new Response('Too large', { status: 413 });
  const r = await fetch('https://api.hyperliquid.xyz/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
