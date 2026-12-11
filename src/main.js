import { Buffer } from 'buffer';
globalThis.Buffer = Buffer;

import { classifyAccount, summarize, VERDICT } from './classify.js';
import { loadWallet, loadMarkets, loadInfos, loadSolPrices, loadListedNames, CURRENCIES } from './data.js';
import { findWallet, runCleanup } from './solana.js';

const $ = (id) => document.getElementById(id);
const INFO_CAP = 150;
const state = { owner: null, wallet: null, rows: [], solPrices: null, currency: localStorage.getItem('tidy.cur') || 'usd', filter: 'all', selected: new Set() };

const LABEL = {
  [VERDICT.KEEP]: ['Worth keeping', 'good'],
  [VERDICT.THIN]: ['Hard to sell', 'warn'],
  [VERDICT.DUST]: ['Dust', 'muted'],
  [VERDICT.RISKY]: ['Looks like spam or unsafe', 'bad'],
  [VERDICT.EMPTY]: ['Empty: deposit to reclaim', 'gift'],
  [VERDICT.NFT]: ['Collectible', 'muted'],
  [VERDICT.FROZEN]: ['Frozen by its creator', 'bad'],
};
const ORDER = [VERDICT.KEEP, VERDICT.THIN, VERDICT.RISKY, VERDICT.DUST, VERDICT.EMPTY, VERDICT.NFT, VERDICT.FROZEN];

// ---------- money formatting in the user's currency ----------
function rate() {
  const p = state.solPrices;
  return p && p.usd ? p[state.currency] / p.usd : 1;
}
function money(usd) {
  if (usd == null || !isFinite(usd)) return '–';
  const v = usd * rate();
  const opts = { style: 'currency', currency: state.currency.toUpperCase(), maximumFractionDigits: v !== 0 && Math.abs(v) < 1 ? 4 : 2 };
  try { return new Intl.NumberFormat(undefined, opts).format(v); } catch { return `${v.toFixed(2)} ${state.currency.toUpperCase()}`; }
}
const sol = (n) => `${n.toLocaleString(undefined, { maximumFractionDigits: 5 })} SOL`;
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function setStatus(text, kind = '') {
  const el = $('status');
  el.hidden = !text;
  el.className = `status ${kind}`;
  el.textContent = text || '';
}

// ---------- loading ----------
async function analyse(owner, doneHtml = '', doneKind = '') {
  state.owner = owner;
  $('results').hidden = true;
  try {
    setStatus('Reading your token accounts from Solana...');
    const [{ accounts, solLamports }, solPrices] = await Promise.all([loadWallet(owner), loadSolPrices().catch(() => null)]);
    state.solPrices = solPrices;
    state.solLamports = solLamports;
    const held = [...new Set(accounts.filter((a) => a.rawAmount !== '0').map((a) => a.mint))];
    setStatus(`Found ${accounts.length} token accounts. Checking ${held.length} tokens against live CoinGecko market data...`);
    const markets = await loadMarkets(held);
    // Red-flag checks cost one API call per token. Tokens with no market at all are already junk,
    // so only check tokens that trade, most valuable first, capped for very large wallets.
    const amountOf = {};
    for (const a of accounts) amountOf[a.mint] = (amountOf[a.mint] || 0) + a.uiAmount;
    const toCheck = held
      .filter((m) => markets[m]?.priceUsd != null)
      .sort((x, y) => amountOf[y] * markets[y].priceUsd - amountOf[x] * markets[x].priceUsd)
      .slice(0, INFO_CAP);
    const flagMsg = (n) => `Checking ${toCheck.length} tradable tokens for red flags (who controls it, can you sell it, who holds it)... ${n}/${toCheck.length}`;
    setStatus(flagMsg(0));
    const infos = await loadInfos(toCheck, 5, (n) => setStatus(flagMsg(n)));
    const nameless = held.filter((m) => !infos[m]?.name && !markets[m]?.name && markets[m]?.listed);
    const names = await loadListedNames(nameless);
    state.rows = accounts.map((a) => {
      const m = markets[a.mint];
      const i = infos[a.mint];
      const c = classifyAccount(a, m, i);
      const n = names[a.mint];
      return { ...a, ...c, name: i?.name || m?.name || n?.name || 'Unknown token', symbol: i?.symbol || m?.symbol || n?.symbol || short(a.mint), image: i?.image || m?.image || n?.image, market: m, info: i };
    });
    state.rows.sort((x, y) => ORDER.indexOf(x.verdict) - ORDER.indexOf(y.verdict) || (y.valueUsd || 0) - (x.valueUsd || 0));
    // Pre-select only the safe, obvious win: empty accounts.
    state.selected = new Set(state.rows.filter((r) => r.verdict === VERDICT.EMPTY).map((r) => r.pubkey));
    setStatus('');
    if (doneHtml) { $('status').hidden = false; $('status').className = `status ${doneKind}`; $('status').innerHTML = doneHtml; }
    render();
  } catch (e) {
    console.error(e);
    setStatus(`Something went wrong: ${e.message}. Check the address and try again.`, 'error');
  }
}

// ---------- rendering ----------
function render() {
  $('results').hidden = false;
  const s = summarize(state.rows, state.solPrices?.usd);
  const solUsd = state.solPrices?.usd ? (state.solLamports / 1e9) * state.solPrices.usd : null;
  $('summary').innerHTML = `
    <div class="who">${state.wallet ? 'Your wallet' : 'Looking at'} <code>${short(state.owner)}</code></div>
    <div class="big">
      <div><div class="k">Tokens worth keeping</div><div class="v">${money(s.keepUsd)}</div></div>
      <div><div class="k">Plain SOL</div><div class="v">${solUsd != null ? money(solUsd) : sol(state.solLamports / 1e9)}</div></div>
      <div class="hl"><div class="k">Deposits you can get back</div><div class="v">${sol(s.reclaimSol)}</div><div class="sub">${s.reclaimUsd != null ? '≈ ' + money(s.reclaimUsd) + ' · ' : ''}from ${s.emptyCount} empty and ${s.burnableCount} junk account${s.burnableCount === 1 ? '' : 's'}</div></div>
    </div>
    <ul class="plain">
      ${s.emptyCount ? `<li>🎁 <b>${s.emptyCount}</b> empty account${s.emptyCount > 1 ? 's are' : ' is'} still holding a deposit. Closing ${s.emptyCount > 1 ? 'them' : 'it'} is free money back.</li>` : ''}
      ${s.riskyCount ? `<li>⚠️ <b>${s.riskyCount}</b> token${s.riskyCount > 1 ? 's look' : ' looks'} like spam or unsafe. Don't interact with links that came with ${s.riskyCount > 1 ? 'them' : 'it'}.</li>` : ''}
      ${s.thinCount ? `<li>🧊 <b>${s.thinCount}</b> token${s.thinCount > 1 ? 's are' : ' is'} hard to sell at full price because too little of ${s.thinCount > 1 ? "them" : "it"} trades.</li>` : ''}
      ${!s.emptyCount && !s.riskyCount && !s.burnableCount ? '<li>✨ This wallet is already tidy.</li>' : ''}
    </ul>`;

  const counts = Object.fromEntries(ORDER.map((v) => [v, state.rows.filter((r) => r.verdict === v).length]));
  $('filters').innerHTML = [['all', `All (${state.rows.length})`], ...ORDER.filter((v) => counts[v]).map((v) => [v, `${LABEL[v][0]} (${counts[v]})`])]
    .map(([k, t]) => `<button class="chip ${state.filter === k ? 'on' : ''}" data-filter="${k}">${esc(t)}</button>`).join('');

  const rows = state.rows.filter((r) => state.filter === 'all' || r.verdict === state.filter);
  $('list').innerHTML = rows.map(rowHtml).join('') + `<p class="attr-line"><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Prices, liquidity and token safety data by CoinGecko API</a></p>`;
  renderCleanup();
}

function rowHtml(r) {
  const [label, tone] = LABEL[r.verdict];
  const selectable = r.canClose || r.canBurn;
  const amount = r.rawAmount === '0' ? '' : `${r.uiAmount.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${esc(r.symbol)}`;
  const swap = r.verdict === VERDICT.KEEP || r.verdict === VERDICT.THIN
    ? `<a href="https://jup.ag/swap/${r.mint}-USDC" target="_blank" rel="noopener">Sell / swap ↗</a>` : '';
  return `
  <div class="row ${tone}">
    <div class="sel">${selectable ? `<input type="checkbox" data-pick="${r.pubkey}" ${state.selected.has(r.pubkey) ? 'checked' : ''} aria-label="Select ${esc(r.symbol)}">` : ''}</div>
    <div class="icon">${r.image ? `<img src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span>${esc((r.symbol || '?').slice(0, 2))}</span>`}</div>
    <div class="main">
      <div class="name">${esc(r.name)} <span class="tag ${tone}">${label}</span></div>
      <div class="why">${r.reasons.map(esc).join(' ')}</div>
      <div class="links"><a href="https://solscan.io/token/${r.mint}" target="_blank" rel="noopener">Token details ↗</a> ${swap}</div>
    </div>
    <div class="val"><div>${r.valueUsd != null && r.rawAmount !== '0' ? money(r.valueUsd) : ''}</div><div class="amt">${amount}</div></div>
  </div>`;
}

function renderCleanup() {
  const picked = state.rows.filter((r) => state.selected.has(r.pubkey));
  const burns = picked.filter((r) => r.rawAmount !== '0');
  const lamports = picked.reduce((a, r) => a + r.lamports, 0);
  const el = $('cleanup');
  if (!picked.length) {
    el.innerHTML = '<p>Tick the accounts you want to clean up. Empty ones are pre-selected because closing them is always safe.</p>';
    return;
  }
  const back = lamports / 1e9;
  el.innerHTML = `
    <h2>Clean up ${picked.length} account${picked.length > 1 ? 's' : ''} and get back ${sol(back)}${state.solPrices?.usd ? ` (≈ ${money(back * state.solPrices.usd)})` : ''}</h2>
    ${burns.length ? `<label class="confirm"><input type="checkbox" id="burnok"> I understand that the ${burns.length} token${burns.length > 1 ? 's' : ''} I picked (${burns.map((r) => esc(r.symbol)).join(', ')}) will be destroyed for good. Only their accounts' deposits come back.</label>` : ''}
    <button id="go" class="primary">${state.wallet ? 'Review in my wallet' : 'Connect wallet to clean up'}</button>
    <p class="fine">A Solana network fee of a fraction of a cent applies per transaction. Your wallet shows you everything before you approve.</p>`;
}

// ---------- events ----------
function initCurrency() {
  $('currency').innerHTML = CURRENCIES.map((c) => `<option value="${c}" ${c === state.currency ? 'selected' : ''}>${c.toUpperCase()}</option>`).join('');
  $('currency').onchange = (e) => { state.currency = e.target.value; localStorage.setItem('tidy.cur', state.currency); if (state.rows.length) render(); };
}

async function connect() {
  const w = findWallet();
  if (!w) {
    setStatus('No Solana wallet found in this browser. Install Phantom or Solflare, or paste an address to look around.', 'error');
    return null;
  }
  const res = await w.connect();
  state.wallet = w;
  const pk = (res?.publicKey || w.publicKey).toString();
  $('connect').textContent = `Connected ${short(pk)}`;
  return pk;
}

$('connect').onclick = async () => { const pk = await connect().catch((e) => setStatus(e.message, 'error')); if (pk) analyse(pk); };
$('lookup').onsubmit = (e) => {
  e.preventDefault();
  const a = $('address').value.trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) { setStatus("That doesn't look like a Solana address.", 'error'); return; }
  state.wallet = null;
  analyse(a);
};
$('filters').onclick = (e) => { const f = e.target.dataset?.filter; if (f) { state.filter = f; render(); } };
$('list').onchange = (e) => {
  const pk = e.target.dataset?.pick; if (!pk) return;
  e.target.checked ? state.selected.add(pk) : state.selected.delete(pk);
  renderCleanup();
};
$('cleanup').onclick = async (e) => {
  if (e.target.id !== 'go') return;
  const picked = state.rows.filter((r) => state.selected.has(r.pubkey));
  if (picked.some((r) => r.rawAmount !== '0') && !$('burnok')?.checked) { setStatus('Please tick the box to confirm that the picked tokens will be destroyed.', 'error'); return; }
  try {
    if (!state.wallet) {
      const pk = await connect(); if (!pk) return;
      if (pk !== state.owner) { setStatus('You connected a different wallet from the one shown, so here it is.'); analyse(pk); return; }
    }
    const results = await runCleanup(state.wallet, state.owner, picked, (t) => setStatus(t));
    const ok = results.filter((r) => r.ok).length;
    const links = results.filter((r) => r.signature).map((r) => `<a href="https://solscan.io/tx/${r.signature}" target="_blank" rel="noopener">${short(r.signature)}</a>`).join(' ');
    const errText = results.find((r) => r.error)?.error;
    const html = `${ok} of ${results.length} transaction${results.length > 1 ? 's' : ''} confirmed. ${links} ${ok < results.length && errText ? esc(errText) : ''}`;
    analyse(state.owner, html, ok === results.length ? 'ok' : 'error');
  } catch (err) {
    setStatus(err?.message?.includes('User rejected') ? 'You cancelled in your wallet. Nothing was changed.' : `Couldn't finish: ${err.message}`, 'error');
  }
};

initCurrency();
const q = new URLSearchParams(location.search).get('address');
if (q) { $('address').value = q; analyse(q); }
