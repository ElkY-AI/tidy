// Serverless proxy for Solana JSON-RPC. Lets you plug in a private RPC URL (env SOLANA_RPC_URL)
// without exposing it, and restricts calls to what Tidy needs.
const METHODS = new Set([
  'getTokenAccountsByOwner', 'getBalance', 'getLatestBlockhash', 'sendTransaction',
  'getSignatureStatuses', 'simulateTransaction', 'getFeeForMessage', 'getAccountInfo', 'getMinimumBalanceForRentExemption',
]);

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > 20 || calls.some((c) => !METHODS.has(c?.method))) {
    res.status(400).json({ error: 'method not allowed' });
    return;
  }
  const upstream = await fetch(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  res.setHeader('content-type', 'application/json');
  res.status(upstream.status).send(await upstream.text());
}
