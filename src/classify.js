// Pure logic: turns raw wallet + CoinGecko data into plain-language verdicts.
// No network, no DOM, so it can be unit-tested with fixtures.

export const THRESHOLDS = {
  dustUsd: 1, // below this a holding is "dust"
  thinLiquidityUsd: 10_000, // pools shallower than this are hard to sell into
  lowScore: 20, // GeckoTerminal trust score (0-100) below this is a red flag
};

export const VERDICT = {
  EMPTY: 'empty',
  KEEP: 'keep',
  THIN: 'thin',
  DUST: 'dust',
  RISKY: 'risky',
  NFT: 'nft',
  FROZEN: 'frozen',
};

const yes = (v) => typeof v === 'string' && v.toLowerCase() === 'yes';

/**
 * @param {object} acct  { pubkey, mint, uiAmount, rawAmount (string), decimals, lamports, frozen, program }
 * @param {object|undefined} market  { priceUsd, liquidityUsd, volume24hUsd, poolCount }
 * @param {object|undefined} info    { mintAuthority, freezeAuthority, isHoneypot, gtScore, top10Pct, name, symbol, image }
 */
export function classifyAccount(acct, market, info) {
  const reasons = [];
  const valueUsd = market?.priceUsd != null ? acct.uiAmount * market.priceUsd : null;
  const isEmpty = acct.rawAmount === '0';

  if (acct.frozen) {
    return { verdict: VERDICT.FROZEN, valueUsd, reasons: ['The token creator has frozen this account, so it cannot be moved or closed.'], canClose: false, canBurn: false };
  }
  if (isEmpty) {
    return { verdict: VERDICT.EMPTY, valueUsd: 0, reasons: ['This account holds nothing, but still locks a small SOL deposit you can get back.'], canClose: true, canBurn: false };
  }
  if (acct.decimals === 0 && acct.uiAmount === 1 && !market?.priceUsd) {
    return { verdict: VERDICT.NFT, valueUsd, reasons: ['Looks like a collectible (NFT). Tidy leaves these alone.'], canClose: false, canBurn: false };
  }

  // Red flags, from CoinGecko token info (security data)
  const flags = [];
  if (yes(info?.isHoneypot)) flags.push('flagged as a honeypot: you may be able to buy but not sell');
  if (yes(info?.freezeAuthority)) flags.push('its creator can still freeze your tokens');
  if (yes(info?.mintAuthority)) flags.push('its creator can still print more of it');
  if (info?.gtScore != null && info.gtScore < THRESHOLDS.lowScore) flags.push(`very low trust score (${Math.round(info.gtScore)}/100)`);
  if (info?.top10Pct != null && info.top10Pct > 80) flags.push(`the top 10 wallets own ${Math.round(info.top10Pct)}% of it`);
  const noMarket = !market || market.priceUsd == null || (!(market.liquidityUsd > 0) && !market.listed);
  if (noMarket) flags.push('no one is trading it on any exchange CoinGecko tracks');

  const serious = yes(info?.isHoneypot) || noMarket || (info?.gtScore != null && info.gtScore < THRESHOLDS.lowScore);

  if (serious) {
    reasons.push(`Likely spam or unsafe: ${flags.join('; ')}.`);
    return { verdict: VERDICT.RISKY, valueUsd, reasons, canClose: false, canBurn: true, flags };
  }
  if (valueUsd != null && valueUsd < THRESHOLDS.dustUsd) {
    reasons.push(`Worth less than $${THRESHOLDS.dustUsd}.`);
    if (flags.length) reasons.push(`Also: ${flags.join('; ')}.`);
    return { verdict: VERDICT.DUST, valueUsd, reasons, canClose: false, canBurn: true, flags };
  }
  // Depth to trade against: pool reserves if known, else 24h volume for coins listed on CoinGecko.
  const depth = market.liquidityUsd > 0 ? market.liquidityUsd : market.volume24hUsd;
  if (!(depth >= THRESHOLDS.thinLiquidityUsd)) {
    reasons.push(`Hard to sell: only about $${fmtCompact(depth)} is available to trade against, so a sale could move the price a lot.`);
    if (flags.length) reasons.push(`Also: ${flags.join('; ')}.`);
    return { verdict: VERDICT.THIN, valueUsd, reasons, canClose: false, canBurn: false, flags };
  }
  // A big holding in a small market: the paper value can't actually be sold at that price.
  if (valueUsd != null && valueUsd > depth) {
    reasons.push(`Hard to sell all of it: you hold about $${fmtCompact(valueUsd)} on paper, but only about $${fmtCompact(depth)} is available to trade against, so you could sell just a part near this price.`);
    if (flags.length) reasons.push(`Also: ${flags.join('; ')}.`);
    return { verdict: VERDICT.THIN, valueUsd, reasons, canClose: false, canBurn: false, flags };
  }
  reasons.push(market.liquidityUsd > 0
    ? `Healthy: about $${fmtCompact(market.liquidityUsd)} available to trade against.`
    : `Healthy: listed on CoinGecko with about $${fmtCompact(market.volume24hUsd)} traded in the last 24 hours.`);
  if (flags.length) reasons.push(`Worth knowing: ${flags.join('; ')}.`);
  return { verdict: VERDICT.KEEP, valueUsd, reasons, canClose: false, canBurn: false, flags };
}

/** Summary numbers for the headline. */
export function summarize(rows, solPriceUsd) {
  const sum = (arr, f) => arr.reduce((a, r) => a + (f(r) || 0), 0);
  const empties = rows.filter((r) => r.verdict === VERDICT.EMPTY);
  const burnable = rows.filter((r) => r.canBurn);
  const reclaimLamports = sum(empties, (r) => r.lamports) + sum(burnable, (r) => r.lamports);
  const reclaimSol = reclaimLamports / 1e9;
  return {
    totalUsd: sum(rows, (r) => r.valueUsd),
    keepUsd: sum(rows.filter((r) => r.verdict === VERDICT.KEEP), (r) => r.valueUsd),
    emptyCount: empties.length,
    burnableCount: burnable.length,
    riskyCount: rows.filter((r) => r.verdict === VERDICT.RISKY).length,
    thinCount: rows.filter((r) => r.verdict === VERDICT.THIN).length,
    reclaimSol,
    reclaimUsd: solPriceUsd ? reclaimSol * solPriceUsd : null,
  };
}

export function fmtCompact(n) {
  if (n == null || !isFinite(n)) return '?';
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toFixed(n < 10 ? 2 : 0);
}

/** Parse CoinGecko onchain /tokens/multi response (with include=top_pools) into a map mint -> market. */
export function parseMulti(json) {
  const out = {};
  const pools = new Map((json?.included || []).filter((x) => x.type === 'pool').map((p) => [p.id, p.attributes]));
  for (const t of json?.data || []) {
    const a = t.attributes || {};
    const poolIds = (t.relationships?.top_pools?.data || []).map((p) => p.id);
    const poolLiq = poolIds.reduce((s, id) => s + (parseFloat(pools.get(id)?.reserve_in_usd) || 0), 0);
    const reserve = parseFloat(a.total_reserve_in_usd);
    out[a.address] = {
      priceUsd: a.price_usd != null ? parseFloat(a.price_usd) : null,
      liquidityUsd: isFinite(reserve) ? reserve : poolLiq,
      volume24hUsd: parseFloat(a.volume_usd?.h24) || 0,
      poolCount: poolIds.length,
      name: a.name,
      symbol: a.symbol,
      image: a.image_url && a.image_url !== 'missing.png' ? a.image_url : null,
    };
  }
  return out;
}

/** Parse CoinGecko onchain /tokens/{address}/info response. */
export function parseInfo(json) {
  const a = json?.data?.attributes;
  if (!a) return undefined;
  return {
    name: a.name,
    symbol: a.symbol,
    image: a.image_url && a.image_url !== 'missing.png' ? a.image_url : null,
    mintAuthority: a.mint_authority,
    freezeAuthority: a.freeze_authority,
    isHoneypot: a.is_honeypot,
    gtScore: a.gt_score,
    top10Pct: a.holders?.distribution_percentage?.top_10 != null ? parseFloat(a.holders.distribution_percentage.top_10) : null,
    holders: a.holders?.count ?? null,
  };
}

/** Parse CoinGecko /simple/token_price/solana response into mint -> market (for listed coins like USDC). */
export function parseSimpleTokenPrice(json) {
  const out = {};
  for (const [addr, v] of Object.entries(json || {})) {
    if (v?.usd == null) continue;
    out[addr] = { priceUsd: v.usd, liquidityUsd: null, volume24hUsd: v.usd_24h_vol || 0, listed: true };
  }
  return out;
}

/** Merge onchain (pools) market data with listed-coin prices. Onchain wins where present. */
export function mergeMarkets(onchain, listed) {
  const out = { ...listed };
  for (const [k, v] of Object.entries(onchain)) {
    const m = { ...(listed[k] || {}), listed: !!listed[k] };
    for (const [f, val] of Object.entries(v)) if (val != null && !(f === 'liquidityUsd' && !(val > 0))) m[f] = val;
    if (m.liquidityUsd === undefined) m.liquidityUsd = null;
    out[k] = m;
  }
  return out;
}
