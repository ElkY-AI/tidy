// Serverless proxy for Solana JSON-RPC. Lets you plug in a private RPC URL (env SOLANA_RPC_URL)
// without exposing it, and restricts calls to what Tidy needs.
const METHODS = new Set([
  'getTokenAccountsByOwner', 'getBalance', 'getLatestBlockhash', 'sendTransaction',
  'getSignatureStatuses', 'simulateTransaction', 'getFeeForMessage', 'getAccountInfo', 'getMinimumBalanceForRentExemption',
]);

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    res.status(400).json({ error: 'bad JSON' });
    return;
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > 20 || calls.some((c) => !METHODS.has(c?.method))) {
    res.status(400).json({ error: 'method not allowed' });
    return;
  }
  // Tolerate copy-paste slips in the env value: spaces, quotes, a missing https://.
  let rpcUrl = (process.env.SOLANA_RPC_URL || '').trim().replace(/^['"]|['"]$/g, '');
  // A bare Helius API key (a UUID) also works: build the Helius mainnet URL from it.
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rpcUrl)) {
    rpcUrl = `https://mainnet.helius-rpc.com/?api-key=${rpcUrl}`;
  } else if (rpcUrl && !/^https?:\/\//.test(rpcUrl)) rpcUrl = 'https://' + rpcUrl;
  if (!rpcUrl) rpcUrl = 'https://api.mainnet-beta.solana.com';
  try {
    const upstream = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    res.setHeader('content-type', 'application/json');
    res.status(upstream.status).send(await upstream.text());
  } catch (e) {
    // Never echo the URL: it contains the RPC key.
    let host = 'invalid';
    try { const h = new URL(rpcUrl).host; host = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(h) && h.length < 60 ? h : 'not-a-hostname'; } catch {}
    res.status(502).json({ error: 'RPC upstream failed', kind: e?.name || 'Error', host, configured: Boolean(process.env.SOLANA_RPC_URL) });
  }
}
