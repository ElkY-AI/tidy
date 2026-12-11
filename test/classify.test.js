import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAccount, summarize, parseMulti, parseInfo, parseSimpleTokenPrice, mergeMarkets, VERDICT } from '../src/classify.js';

const acct = (o) => ({ pubkey: 'A', mint: 'M', uiAmount: 100, rawAmount: '100', decimals: 0, lamports: 2039280, frozen: false, ...o });

test('empty account -> reclaimable', () => {
  const r = classifyAccount(acct({ rawAmount: '0', uiAmount: 0 }));
  assert.equal(r.verdict, VERDICT.EMPTY); assert.equal(r.canClose, true);
});
test('frozen account is never closable', () => {
  const r = classifyAccount(acct({ frozen: true, rawAmount: '0' }));
  assert.equal(r.verdict, VERDICT.FROZEN); assert.equal(r.canClose, false); assert.equal(r.canBurn, false);
});
test('NFT is left alone', () => {
  const r = classifyAccount(acct({ uiAmount: 1, rawAmount: '1', decimals: 0 }), undefined, undefined);
  assert.equal(r.verdict, VERDICT.NFT); assert.equal(r.canBurn, false);
});
test('no market -> risky, burnable', () => {
  const r = classifyAccount(acct({ decimals: 6, uiAmount: 5e6, rawAmount: '5000000000000' }), undefined, { isHoneypot: 'unknown' });
  assert.equal(r.verdict, VERDICT.RISKY); assert.equal(r.canBurn, true);
});
test('honeypot -> risky even with liquidity', () => {
  const r = classifyAccount(acct({ decimals: 6 }), { priceUsd: 1, liquidityUsd: 1e6 }, { isHoneypot: 'yes' });
  assert.equal(r.verdict, VERDICT.RISKY);
});
test('dust under $1', () => {
  const r = classifyAccount(acct({ decimals: 6, uiAmount: 10 }), { priceUsd: 0.01, liquidityUsd: 1e6 }, { gtScore: 70 });
  assert.equal(r.verdict, VERDICT.DUST); assert.equal(r.canBurn, true);
});
test('thin liquidity', () => {
  const r = classifyAccount(acct({ decimals: 6, uiAmount: 1000 }), { priceUsd: 1, liquidityUsd: 3000 }, { gtScore: 50 });
  assert.equal(r.verdict, VERDICT.THIN); assert.equal(r.canBurn, false);
});
test('healthy keep, with warning flags kept', () => {
  const r = classifyAccount(acct({ decimals: 6, uiAmount: 1000 }), { priceUsd: 1, liquidityUsd: 2e6 }, { gtScore: 80, mintAuthority: 'yes' });
  assert.equal(r.verdict, VERDICT.KEEP); assert.match(r.reasons.join(' '), /print more/);
});
test('USDC via listed fallback is healthy, not spam', () => {
  const listed = parseSimpleTokenPrice({ EPj: { usd: 1, usd_24h_vol: 5e9 } });
  const m = mergeMarkets({}, listed);
  const r = classifyAccount(acct({ mint: 'EPj', decimals: 6, uiAmount: 50 }), m.EPj, undefined);
  assert.equal(r.verdict, VERDICT.KEEP);
});
test('merge keeps listed price when onchain price is null', () => {
  const m = mergeMarkets({ X: { priceUsd: null, liquidityUsd: 0, poolCount: 0 } }, { X: { priceUsd: 2, liquidityUsd: null, volume24hUsd: 1e6, listed: true } });
  assert.equal(m.X.priceUsd, 2); assert.equal(m.X.listed, true);
});
test('parseMulti on real GeckoTerminal shape', () => {
  const json = {"data":[{"id":"solana_Dez","type":"token","attributes":{"address":"Dez","name":"Bonk","symbol":"Bonk","decimals":5,"image_url":"https://x/bonk.jpg","price_usd":"0.000001896701881","total_reserve_in_usd":"1311389.07","volume_usd":{"h24":"500884.6"}},"relationships":{"top_pools":{"data":[{"id":"solana_P1","type":"pool"}]}}}],"included":[{"id":"solana_P1","type":"pool","attributes":{"reserve_in_usd":"191706.4578"}}]};
  const m = parseMulti(json);
  assert.ok(Math.abs(m.Dez.priceUsd - 0.0000018967) < 1e-9); assert.ok(m.Dez.liquidityUsd > 1e6); assert.equal(m.Dez.poolCount, 1);
});
test('parseInfo on real shape', () => {
  const i = parseInfo({ data: { attributes: { name: 'Bonk', mint_authority: 'no', freeze_authority: 'no', is_honeypot: 'unknown', gt_score: 60.9, holders: { count: 1015419, distribution_percentage: { top_10: '40.9598' } } } } });
  assert.equal(i.top10Pct, 40.9598); assert.equal(i.holders, 1015419);
});
test('summary reclaim math', () => {
  const rows = [
    { verdict: VERDICT.EMPTY, lamports: 2039280, canBurn: false, valueUsd: 0 },
    { verdict: VERDICT.RISKY, lamports: 2039280, canBurn: true, valueUsd: null },
    { verdict: VERDICT.KEEP, lamports: 2039280, canBurn: false, valueUsd: 100 },
  ];
  const s = summarize(rows, 200);
  assert.equal(s.emptyCount, 1); assert.equal(s.burnableCount, 1);
  assert.ok(Math.abs(s.reclaimSol - 0.00407856) < 1e-9); assert.ok(Math.abs(s.reclaimUsd - 0.815712) < 1e-6);
  assert.equal(s.totalUsd, 100);
});
test('holding bigger than the market -> hard to sell, not "worth keeping"', () => {
  const r = classifyAccount(acct({ decimals: 6, uiAmount: 5e8 }), { priceUsd: 0.0016, liquidityUsd: 85900 }, { gtScore: 70 });
  assert.equal(r.verdict, VERDICT.THIN); assert.equal(r.canBurn, false);
  assert.match(r.reasons[0], /on paper/);
});
