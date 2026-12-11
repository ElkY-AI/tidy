import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { planInstructions } from '../src/solana.js';

const T = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const k = () => Keypair.generate().publicKey.toBase58();

test('empty -> close only; non-empty -> burn + close, kept together, owner gets rent', () => {
  const owner = k();
  const rows = [
    { pubkey: k(), mint: k(), rawAmount: '0', decimals: 6, program: T },
    { pubkey: k(), mint: k(), rawAmount: '123456', decimals: 6, program: T22 },
  ];
  const [batch] = planInstructions(owner, rows);
  assert.equal(batch.length, 3);
  assert.equal(batch[0].programId.toBase58(), T);
  assert.equal(batch[1].programId.toBase58(), T22);
  assert.equal(batch[2].programId.toBase58(), T22);
  // closeAccount keys: [account, destination, owner]
  assert.equal(batch[0].keys[1].pubkey.toBase58(), owner);
  assert.equal(batch[2].keys[1].pubkey.toBase58(), owner);
});

test('batches never exceed 10 instructions and never split a burn from its close', () => {
  const owner = k();
  const rows = Array.from({ length: 13 }, (_, i) => ({ pubkey: k(), mint: k(), rawAmount: i % 2 ? '5' : '0', decimals: 0, program: T }));
  const batches = planInstructions(owner, rows);
  const total = batches.reduce((a, b) => a + b.length, 0);
  assert.equal(total, 13 + 6);
  for (const b of batches) {
    assert.ok(b.length <= 10);
    // a burn (instruction tag 15 = BurnChecked) must be followed by a close in the same batch
    b.forEach((ix, i) => { if (ix.data[0] === 15) assert.equal(b[i + 1]?.data[0], 9); });
  }
});
