// Builds and sends the clean-up transactions: close empty token accounts, and
// burn-then-close worthless ones. Closing returns each account's SOL deposit to the owner.
import { PublicKey, Transaction, Connection } from '@solana/web3.js';
import { createCloseAccountInstruction, createBurnCheckedInstruction } from '@solana/spl-token';

const MAX_IX_PER_TX = 10;

export function connection() {
  return new Connection(`${location.origin}/api/rpc`, { commitment: 'confirmed', disableRetryOnRateLimit: false });
}

/** Group the chosen rows into instruction batches. Pure apart from key parsing; tested. */
export function planInstructions(ownerStr, rows) {
  const owner = new PublicKey(ownerStr);
  const ixs = [];
  for (const r of rows) {
    const account = new PublicKey(r.pubkey);
    const programId = new PublicKey(r.program);
    const group = [];
    if (r.rawAmount !== '0') {
      group.push(createBurnCheckedInstruction(account, new PublicKey(r.mint), owner, BigInt(r.rawAmount), r.decimals, [], programId));
    }
    group.push(createCloseAccountInstruction(account, owner, owner, [], programId));
    ixs.push(group);
  }
  // Keep each account's burn+close together in the same transaction.
  const batches = [];
  let cur = [];
  for (const g of ixs) {
    if (cur.length + g.length > MAX_IX_PER_TX) { batches.push(cur); cur = []; }
    cur.push(...g);
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/** Find an injected Solana wallet (Phantom, Solflare, Backpack all expose this shape). */
export function findWallet() {
  const w = window.phantom?.solana || window.solflare || window.backpack || window.solana;
  return w && typeof w.connect === 'function' ? w : null;
}

/**
 * Sign with the user's wallet and send. Calls onProgress(text) as it goes.
 * Returns [{ signature, ok, error }].
 */
export async function runCleanup(wallet, ownerStr, rows, onProgress) {
  const conn = connection();
  const owner = new PublicKey(ownerStr);
  const batches = planInstructions(ownerStr, rows);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const txs = batches.map((ixs) => {
    const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight });
    tx.add(...ixs);
    return tx;
  });
  onProgress(`Waiting for you to approve ${txs.length} transaction${txs.length > 1 ? 's' : ''} in your wallet...`);
  let signed;
  if (wallet.signAllTransactions) signed = await wallet.signAllTransactions(txs);
  else { signed = []; for (const t of txs) signed.push(await wallet.signTransaction(t)); }
  const results = [];
  for (let i = 0; i < signed.length; i++) {
    onProgress(`Sending ${i + 1} of ${signed.length}...`);
    try {
      const signature = await conn.sendRawTransaction(signed[i].serialize(), { skipPreflight: false, maxRetries: 3 });
      results.push({ signature, ok: await waitFor(conn, signature) });
    } catch (e) {
      results.push({ signature: null, ok: false, error: e.message || String(e) });
    }
  }
  return results;
}

async function waitFor(conn, signature, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { value } = await conn.getSignatureStatuses([signature]);
    const s = value[0];
    if (s?.err) return false;
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}
