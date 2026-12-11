# Tidy: find the money hiding in your Solana wallet

**Long Tail hackathon, Consumer Apps track.** Built from scratch during the hackathon (December 2026).

Most Solana wallets are cluttered: airdropped spam, tokens worth a few cents, coins nobody trades any more, and dozens of empty token accounts. Each of those accounts locks up a SOL deposit (about 0.002 SOL). Tidy checks every token against live CoinGecko market and safety data and tells you, in plain words, what's worth keeping, what's hard to sell, and what's junk. Then it gets your deposits back in one click.

It's built for people who are new to crypto: no charts, no jargon, one clear answer per token.

<!-- Screenshots from the live app go here (docs/*.png) -->

## What it does

1. **Connect a wallet** (Phantom, Solflare, Backpack) or **paste any address** to look around read-only.
2. Tidy reads every token account the wallet owns on Solana (classic SPL and Token-2022).
3. For each token, it asks CoinGecko:
   - what it's worth (onchain DEX price, or CoinGecko's listed price for coins like USDC),
   - how much liquidity there is to sell into,
   - whether it's safe: mint authority, freeze authority, honeypot flag, GeckoTerminal trust score, and how concentrated the holders are.
4. Every token gets one plain-language verdict:
   - **Worth keeping**: real value, healthy market.
   - **Hard to sell**: has value on paper, but too little liquidity to sell without moving the price.
   - **Looks like spam or unsafe**: no market, honeypot, creator can freeze it, very low trust score.
   - **Dust**: worth less than $1.
   - **Empty**: holds nothing but still locks a deposit.
   - Collectibles (NFTs) and frozen accounts are left alone.
5. **Clean up**: empty accounts are pre-selected, because closing them is always safe. You can also tick spam and dust tokens to burn them and close their accounts. Tidy builds the transactions and your wallet shows you everything before you approve. The deposits go straight back to you.
6. Values can be shown in USD, EUR, GBP, CAD, AUD, INR, NGN, PHP, MYR, BRL or JPY.

## How CoinGecko API is used

The CoinGecko data drives every verdict. All calls go through a small server-side proxy (`api/cg.js`) so the API key never reaches the browser or this repo.

| Endpoint | What Tidy uses it for |
|---|---|
| `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Onchain price and total liquidity (reserve in USD) for up to 30 tokens per call |
| `GET /onchain/networks/solana/tokens/{address}/info` | Safety checks: mint authority, freeze authority, honeypot flag, GT trust score, top-10 holder share |
| `GET /simple/token_price/solana?contract_addresses=…&include_24hr_vol=true` | Prices and volume for coins listed on CoinGecko (USDC, USDT and other majors) |
| `GET /coins/solana/contract/{address}` | Name and logo for listed coins |
| `GET /simple/price?ids=solana&vs_currencies=…` | SOL price in 11 currencies, to value deposits and convert everything to the user's currency |

CoinGecko data is attributed on every screen where it appears ("Data by CoinGecko API").

## How Solana is used

- Reads the wallet's token accounts (`getTokenAccountsByOwner`, both the SPL Token and Token-2022 programs) and SOL balance.
- Connects the user's wallet (Phantom, Solflare or Backpack, injected provider).
- Builds real transactions with `@solana/web3.js` and `@solana/spl-token`:
  - `CloseAccount` for empty accounts, returning the deposit to the owner,
  - `BurnChecked` followed by `CloseAccount` for junk tokens the user picks.
- Batches up to 10 instructions per transaction, never splitting a burn from its close, and asks the wallet to sign them all at once.
- Confirms each transaction and links it on Solscan.

## Run it yourself

Requirements: Node 20+, a CoinGecko API key, and a Solana RPC URL. Public Solana endpoints block the token-account lookup, so use a free key from a provider such as Helius.

```bash
npm install
cp .env.example .env.local   # then fill in the values
npx vercel dev               # runs the app and the /api functions locally
```

Environment variables (see `.env.example`):

- `COINGECKO_API_KEY`: your CoinGecko Pro or Analyst key (server-side only). A free Demo key works too, as `COINGECKO_DEMO_API_KEY`.
- `SOLANA_RPC_URL`: your Solana mainnet RPC URL.

Tests (classification rules, transaction planning, API proxy safety): `npm test`

### Deploy

Import the repo into Vercel, add the two environment variables, and deploy. No other setup is needed.

## Project layout

```
index.html, src/main.js   UI
src/classify.js           plain-language verdicts (pure, unit-tested)
src/data.js               CoinGecko + Solana RPC data loading
src/solana.js             transaction building and sending
api/cg.js                 CoinGecko proxy (key stays on the server, endpoint allowlist)
api/rpc.js                Solana RPC proxy (method allowlist)
test/                     unit tests and a browser end-to-end test with fixtures
```

## Safety notes

- Tidy never signs anything itself; the user's wallet asks before every action.
- Burning is opt-in per token, with an explicit "destroyed for good" confirmation.
- NFTs and frozen accounts are never selectable.
- Not financial advice. A "Worth keeping" verdict is about market health, not a recommendation to buy.

## Built with AI assistance

This project was written with the help of Claude (Anthropic) as a coding assistant.

## License

MIT
