// Network helpers: CoinGecko (through our /api/cg proxy) and Solana RPC (through /api/rpc).
import { parseMulti, parseInfo, parseSimpleTokenPrice, mergeMarkets } from './classify.js';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const CURRENCIES = ['usd', 'eur', 'gbp', 'cad', 'aud', 'inr', 'ngn', 'php', 'myr', 'brl', 'jpy'];

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

async function cg(path, params = {}) {
  const qs = new URLSearchParams({ path, ...params });
  const r = await fetch(`/api/cg?${qs}`);
  if (!r.ok) throw new Error(`CoinGecko request failed (${r.status})`);
  return r.json();
}

let rpcId = 0;
export async function rpc(method, params) {
  const r = await fetch('/api/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'Solana RPC error');
  return j.result;
}

/** All SPL token accounts (classic + Token-2022) owned by a wallet, plus its SOL balance. */
export async function loadWallet(owner) {
  const [classic, t22, bal] = await Promise.all([
    rpc('getTokenAccountsByOwner', [owner, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
    rpc('getTokenAccountsByOwner', [owner, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
    rpc('getBalance', [owner, { commitment: 'confirmed' }]),
  ]);
  const toAcct = (program) => (x) => {
    const info = x.account.data.parsed.info;
    return {
      pubkey: x.pubkey,
      mint: info.mint,
      rawAmount: info.tokenAmount.amount,
      uiAmount: info.tokenAmount.uiAmount ?? Number(info.tokenAmount.uiAmountString) ?? 0,
      decimals: info.tokenAmount.decimals,
      frozen: info.state === 'frozen',
      lamports: x.account.lamports,
      program,
    };
  };
  return {
    solLamports: bal.value,
    accounts: [...classic.value.map(toAcct(TOKEN_PROGRAM)), ...t22.value.map(toAcct(TOKEN_2022_PROGRAM))],
  };
}

/** Market data (price, liquidity) for many mints, from CoinGecko onchain + listed-coin prices. */
export async function loadMarkets(mints) {
  if (!mints.length) return {};
  const onchain = {};
  const listed = {};
  for (const group of chunk(mints, 30)) {
    const [multi, simple] = await Promise.all([
      cg(`/onchain/networks/solana/tokens/multi/${group.join(',')}`, { include: 'top_pools' }).catch(() => null),
      cg('/simple/token_price/solana', { contract_addresses: group.join(','), vs_currencies: 'usd', include_24hr_vol: 'true' }).catch(() => null),
    ]);
    Object.assign(onchain, parseMulti(multi));
    Object.assign(listed, parseSimpleTokenPrice(simple));
  }
  return mergeMarkets(onchain, listed);
}

/** Security info (mint/freeze authority, honeypot, trust score, holder concentration) per mint. */
export async function loadInfos(mints, concurrency = 5, onProgress = () => {}) {
  const out = {};
  const queue = [...mints];
  let done = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (queue.length) {
        const m = queue.shift();
        try {
          out[m] = parseInfo(await cg(`/onchain/networks/solana/tokens/${m}/info`));
        } catch {
          out[m] = undefined;
        }
        onProgress(++done);
      }
    }),
  );
  return out;
}

/** SOL price in every supported currency, used to convert USD values for the user. */
export async function loadSolPrices() {
  const j = await cg('/simple/price', { ids: 'solana', vs_currencies: CURRENCIES.join(',') });
  return j.solana;
}

/** Name, symbol and logo for coins listed on CoinGecko (used when onchain info has none, e.g. USDC). */
export async function loadListedNames(mints) {
  const out = {};
  await Promise.all(mints.slice(0, 25).map(async (m) => {
    try {
      const j = await cg(`/coins/solana/contract/${m}`);
      out[m] = { name: j.name, symbol: (j.symbol || '').toUpperCase(), image: j.image?.small || null };
    } catch { /* not listed */ }
  }));
  return out;
}
