import test from 'node:test';
import assert from 'node:assert/strict';
import cg from '../api/cg.js';
import rpc from '../api/rpc.js';

function mockRes() {
  const r = { code: 0, headers: {}, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (o) => { r.body = o; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
}

test('cg proxy adds key server-side and rejects unknown endpoints', async () => {
  process.env.COINGECKO_API_KEY = 'secret-key';
  let seen;
  globalThis.fetch = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, text: async () => '{"ok":1}' }; };
  const res = mockRes();
  await cg({ url: '/api/cg?path=/onchain/networks/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/info' }, res);
  assert.equal(res.code, 200);
  assert.equal(seen.url, 'https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/info');
  assert.equal(seen.opts.headers['x-cg-pro-api-key'], 'secret-key');
  assert.ok(!res.body.includes('secret-key'));

  const bad = mockRes();
  await cg({ url: '/api/cg?path=/key' }, bad);
  assert.equal(bad.code, 400);
  const sneaky = mockRes();
  await cg({ url: '/api/cg?path=/simple/price/../../key' }, sneaky);
  assert.equal(sneaky.code, 400);
});

test('cg proxy passes only allowed query params', async () => {
  let seen;
  globalThis.fetch = async (url) => { seen = url; return { ok: true, status: 200, text: async () => '{}' }; };
  await cg({ url: '/api/cg?path=/simple/price&ids=solana&vs_currencies=usd&x_cg_pro_api_key=evil' }, mockRes());
  assert.equal(seen, 'https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd');
});

test('rpc proxy allows only listed methods', async () => {
  globalThis.fetch = async () => ({ status: 200, text: async () => '{"result":1}' });
  const ok = mockRes();
  await rpc({ method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'getBalance', params: ['x'] } }, ok);
  assert.equal(ok.code, 200);
  const no = mockRes();
  await rpc({ method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'getProgramAccounts', params: [] } }, no);
  assert.equal(no.code, 400);
});
