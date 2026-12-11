// Serverless proxy for the CoinGecko API. Keeps the API key on the server so it never
// reaches the browser or the repo. Only a short allowlist of read-only endpoints is served.
const ALLOWED = [
  /^\/onchain\/networks\/solana\/tokens\/multi\/[1-9A-HJ-NP-Za-km-z,]{32,2000}$/,
  /^\/onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}\/info$/,
  /^\/simple\/token_price\/solana$/,
  /^\/simple\/price$/,
  /^\/coins\/solana\/contract\/[1-9A-HJ-NP-Za-km-z]{32,44}$/,
];
const ALLOWED_QUERY = new Set(['include', 'contract_addresses', 'vs_currencies', 'ids', 'include_24hr_vol']);

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://local');
  const path = url.searchParams.get('path') || '';
  if (!ALLOWED.some((re) => re.test(path))) {
    res.status(400).json({ error: 'endpoint not allowed' });
    return;
  }
  const pro = process.env.COINGECKO_API_KEY;
  const demo = process.env.COINGECKO_DEMO_API_KEY;
  if (!pro && !demo) {
    res.status(500).json({ error: 'Server is missing COINGECKO_API_KEY. See README.' });
    return;
  }
  const base = pro ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
  const qs = new URLSearchParams();
  for (const [k, v] of url.searchParams) if (ALLOWED_QUERY.has(k)) qs.set(k, v);
  const upstream = await fetch(`${base}${path}${qs.size ? '?' + qs : ''}`, {
    headers: pro ? { 'x-cg-pro-api-key': pro, accept: 'application/json' } : { 'x-cg-demo-api-key': demo, accept: 'application/json' },
  });
  const body = await upstream.text();
  res.setHeader('content-type', 'application/json');
  // Prices change, but not every second: cache at the edge to save API calls.
  if (upstream.ok) res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=300');
  res.status(upstream.status).send(body);
}
