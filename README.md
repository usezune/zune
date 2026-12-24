# ZUNE
Coins launch on Solana, in markets that run on ZEC. People can pay, and be paid, in SOL or ZEC. Each coin gets a matching rune on Zcash, kept in a two-key vault, and holders can move between the two.

**Not audited. Do not use with real money.** It refuses real Solana, and never sends to real Zcash, unless both are switched on by hand.

## Run it with play money
`npm install --ignore-scripts`, `npm run build:program`, then `npm run dev`. That starts a private copy of Solana (real Meteora programs), a pretend Zcash, the co-signer as its own program, and the server on http://localhost:4747. It starts fresh each time, then launches eight demo coins with bot traders so the pages have something in them (`ZUNE_DEMO=off` turns that off). `npm test` runs everything.
Needs Node 24, and in `~/.zune-tools`: Solana platform-tools v1.59 and Surfpool 1.11.0.

## Kinds of launch
| `venue` | What it is | Trading fee |
|---|---|---|
| `meteora` | Curve, then Meteora's permanent pool | 1%, 3% or 5%: maker 60%, ZUNE 20%, Meteora 20% |
| `pump` | pump.fun curve priced in ZEC | 1.95%: maker 0.75, ZUNE 0.25, pump.fun 0.95 |
| `raydium` | Raydium LaunchLab curve priced in ZEC | 1.5%: maker 0.94, ZUNE 0.31, Raydium 0.25 |
| `mined` | 40% in a locked pool from the start, 60% can only be mined. No first buy | 1%, 3% or 5%, split like Meteora |
| `zero` | No token. The rune itself trades in ZUNE's program and never graduates | `fee` 1 is 1.5% (maker 1, ZUNE 0.5); 3 is 3% (maker 2.4, ZUNE 0.6) |

pump.fun and Raydium set their own shares and may change them. The percentages for them hold before graduation.

| File | Job |
|---|---|
| `program/` | The Solana bridge and Zero mode: locks, approvals, refunds, daily limits, 48-hour delays |
| `program/mine/` | The mine. No owner, no pause, no settings |
| `cosigner.mjs`, `src/cosigner.mjs` | The second key. Checks both chains itself and signs only what it rebuilt |
| `src/engine.mjs` | Makes runes, pays out, credits deposits, refunds, renews vaults, checks backing |
| `src/market.mjs` | Launches, trades, graduation, history |
| `src/venues.mjs` | pump.fun and Raydium launches, and the switch between all kinds |
| `src/zero.mjs` | Zero mode, and orders signed by Zcash wallets |
| `src/mined.mjs`, `mine.mjs`, `puzzle.mjs` | Mined launches, the mine, and the puzzle solver (also for the browser) |
| `src/sol.mjs` | Paying in SOL: swaps SOL and ZEC through Jupiter inside the trade, and refuses any swap that does more than it should |
| `src/swaps.mjs` | Real ZEC in and out through NEAR Intents |
| `src/private.mjs` | Private launches: words, wallets and password lock. Runs only in the browser |
| `src/fees.mjs` | Fee sharing and holder payouts |
| `src/vault.mjs`, `zrune.mjs`, `zcash.mjs`, `script.mjs` | Vault scripts, ZRunes messages, Zcash transactions |
| `src/ledger.mjs`, `names.mjs`, `chain.mjs` | Rune balances, taken names, Zcash node access |
| `src/app.mjs`, `server.mjs` | Public API |
| `src/outbox.mjs` | Sends each Solana transaction once, even after a crash |
| `scripts/admin.mjs` | Pause, limits and key changes |
| `scripts/deploy.mjs`, `src/loader.mjs` | Puts the programs on Solana, checks them byte by byte, hands over control |
| `scripts/preflight.mjs` | Checks everything before going live |
| `scripts/rescue.mjs`, `backup-key.mjs` | The third vault key, and moving runes with it |
| `src/watch.mjs` | Database backups and alerts |
| `tools/zcash-check/` | Judges our Zcash transactions with Zcash's own Rust code |
| `hosting/` | Service files and settings for the two machines |

## The website
The pages live in `web/` (Preact, one stylesheet, Inter Tight) and are built into `public/` with `npm run build:web`. `npm run dev` builds them first; run the build yourself before `npm start`.

- `/` is the homepage and stands alone. **Open app** leads to the app: `/coins`, `/launch`, `/coin/<address>`, `/swap`, `/private`, `/wallet`. `/docs/<page>` is the documentation.
- Real wallets connect through Wallet Standard, on desktop as extensions and on phones by opening the page inside the wallet's app. In play mode they only sign, ZUNE relays it to the private copy, and they are topped up with play money. The play wallet only exists in play mode.
- ZUNE relays a signed transaction only if it still does exactly what ZUNE built (`src/relay.mjs`). A wallet may add a priority fee or Lighthouse checks.
- Market cap is always in dollars. The rate is the middle answer of Coinbase, Kraken, Jupiter and NEAR Intents (`src/price.mjs`) and is for display only.
- Two addresses: set `ZUNE_HOME_URL` for the homepage and docs and `ZUNE_PUBLIC_URL` for the app. Each page redirects to its own address. `npm run build:web && node scripts/two-addresses.mjs` rehearses it at http://zune.localhost:4790. Without `ZUNE_HOME_URL` one address serves everything.
- Private wallets are made and locked in the browser. Their keys never reach the server.
- `web/glass.js` draws the smoked glass: one full-screen WebGL layer behind the page holds the gold beam and bends it through every box. The list at the top of that file says which boxes count as glass. Browsers without WebGL, and people who ask for less transparency, get plain dark boxes.
- `designs/` holds the three glass mockups. Smoke is the one the site follows. View them with `node designs/serve.mjs`.
- `web/logos/` holds other companies' logos, taken from their own sites and GitHub. Check their brand rules before going public.
- The security policy blocks inline styles and scripts, so set styles from code or the stylesheet.

## API
Amounts are whole numbers in the smallest unit (ZEC 8 decimals, coins 6). Every `tx` is unsigned by the user; their wallet signs and sends it.
- GET `/api/status`, `/api/coins?q=&sort=new|cap|volume&limit=&skip=`, `/api/coins/:mint`, `/api/coins/:mint/trades?limit=&wallet=`, `/api/coins/:mint/holders`, `/api/coins/:mint/traders`, `/api/coins/:mint/candles?seconds=`, `/api/stats`, `/api/live`, `/api/quote?mint=&side=&amount=&pay=sol|zec`, `/api/first?venue=&fee=&amount=`, `/api/name?name=`, `/api/activity?user=`
- POST `/api/launch` {venue, user, name, symbol, about, runeName, runeSymbol, fee, firstBuy, pic, website, twitter, telegram, routes:[{to, percent}]}
- POST `/api/trade` {user, mint, side, amount, slippageBps, pay: sol|zec}. If the answer has `next`, send its `tx`, then POST `next.body` to `/api/` + `next.path`; `/api/convert` {user, to: zec|sol, amount}; `/api/fees/claim` {user, mint}
- POST `/api/bridge/out` {user, mint, amount, zcash}; `/api/bridge/in` {user, mint}; `/api/bridge/refund` and `/api/bridge/close` {user, request}
- GET `/api/launch?mint=` says how far a launch is. POST `/api/send` {tx} sends a signed transaction that ZUNE built in the last three minutes; GET `/api/sent?signature=`
- Swaps: POST `/api/swap/quote` and `/api/swap/start` {from, to, amount, recipient, refund} with `zcash`, `zec` or `sol`; `/api/swap/pay` {user, address}; GET `/api/swap?address=`
- Zcash wallets in Zero mode: GET `/api/zcash/connect?address=`, then POST it back signed {address, at, signature} to get an `owner`. GET `/api/zcash/wallet?owner=`. POST `/api/zcash/order/text` {owner, mint, action: buy|sell|out|cash, amount, to}, sign the text, then POST `/api/zcash/order` {...order, address, signature}. Swaps and `/api/bridge/in` take `owner` too
- Mining: GET `/api/mine?mint=&owner=`; POST `/api/mine/join` {owner, key, mint, fund}, `/api/mine/result` {key, mint, nonce, difficulty, solution}, `/api/mine/claim` {user, mint}, `/api/mine/leave` {key, mint}

The site also uses `GET /api/balances?user=` and `GET /api/made?user=`. `POST /api/play` hands out play money and only works when `ZUNE_PLAY` is set, which also switches real swaps off.

## Play money on the internet
`render.yaml` runs the play-money version on Render's Starter plan: 512 MB. The server and co-signer share one program there (`ZUNE_TOGETHER=0` splits them) and the private Solana keeps its state on disk (`ZUNE_ON_DISK=1`), which keeps its memory down. Real-money setups never share.

`scripts/front-door.mjs` stands in front of it. It keeps recent copies of pages, coins and charts, and restarts ZUNE by itself if it stops, hangs for three minutes, stays above 420 MB (`ZUNE_MEMORY_LIMIT`, at most every ten minutes) or suddenly jumps past 470 MB. The first use of a Solana program takes up to 120 MB for a moment, so each one is used once at startup, while there is room. The world is saved as it goes, so ZUNE comes back in seconds with the same coins, trades and wallets. If it cannot start from its saved world twice, it starts a new one. Visitors see the saved copies meanwhile; trades are refused with a short message until it is back. It cannot help if the host itself goes down.
 Render builds it from this repository; run `npm run build:web` before committing, because `public/` is served as it is. Only the website is reachable; the private Solana, pretend Zcash, co-signer and faucet stay inside. The play world starts over only when the whole container is replaced: on a deploy, or if the host stops it. It has no real keys or money. `hosting/play/fly.toml` does the same on Fly.io.

## Rehearse on Solana's test network
`node scripts/rehearse.mjs --yes` runs launches, trades, bridging, mining, graduation, fee payments and Zero mode on Solana devnet, against the programs installed there. Zcash is still pretend and runs on this computer. `ZUNE_REHEARSE=meteora,graduate,mined,zero` picks some of the flows. Keys, logs and results stay in `~/.zune-devnet`.

- It uses a test ZEC of its own. pump.fun and Raydium accept only listed currencies on devnet, so they are switched off (`ZUNE_WITHOUT=pump,raydium`), and there is no SOL-to-ZEC swap. Those are covered by the tests against a private copy of real Solana.
- Zero mode only takes the real ZEC address, which is built into the bridge. `--bridge test --yes` installs the same program on devnet with that one address swapped; `--bridge real --yes` puts the real build back. Check with `scripts/deploy.mjs verify`.
- `ZUNE_REHEARSAL=devnet` is what allows a pretend Zcash beside a real network. It refuses to start anywhere but devnet.

## Going live
Every script says what it will do and needs `--yes` to do it. Rehearse on Solana devnet and Zcash testnet first. Both programs are installed on devnet: bridge `7Dup1yi7pJV4pDzEoU9KZYX3GG2GUvi8Gm2BJHarbopE`, mine `2mFAK4t5zGf61t2JAoqJwWVyhZ2josNHwdjTJo1p4JF9`.
1. **Two machines.** ZUNE runs one, someone independent runs the other. Each has its own Solana connection and Zcash node with the address index on. Use the files in `hosting/`. Write a long password to `/etc/zune/keypass` on each.
2. **Keys.** Run `node server.mjs keys > server-keys.json` on the first and `node cosigner.mjs keys > co-keys.json` on the second. On an offline computer run `node scripts/backup-key.mjs offline.json`. Only the public parts are shared.
3. **Public facts.** `node scripts/deploy.mjs shared server-keys.json co-keys.json <backup public key> shared.json`, then copy `shared.json` to both machines.
4. **Programs.** `npm run build:program`, then `node scripts/deploy.mjs programs` with `ZUNE_KEYPAIR` (pays) and `ZUNE_PROGRAM_KEYS` (a folder to keep). An upload that stops can be run again.
   For the "verified" badge, install the files made by `.github/workflows/programs.yml`, not a local build: that is the official reproducible build (Agave 4.4.2 image, format 3). Then, while the installing wallet still owns the programs and before the handover: `solana-verify verify-from-repo --program-id <address> --mount-path program --library-name zune_bridge --arch v3 --commit-hash <commit> https://github.com/usezune/zune`, `solana-verify remote submit-job --program-id <address> --uploader <installing wallet>`, and the same for `zune_mine`. `node scripts/idl.mjs <bridge> <mine>` writes the IDLs; `npx @solana-program/program-metadata write idl <address> idl/zune_bridge.json` publishes one. The security contact is inside both programs (`program/src/contact.rs`).
5. **Settings.** `node scripts/admin.mjs init settings.json`. Use a multisig as `admin`.
6. **Handover.** `node scripts/deploy.mjs handover <multisig>`. Until then one wallet can replace the programs and skip the 48-hour wait. Give the multisig its own delay of at least 48 hours.
   To keep one ordinary wallet in charge instead, set `ZUNE_ONE_WALLET=<that address>` on the main machine. The check then warns instead of failing, and the homepage and docs tell visitors that the team runs both machines and can update the programs without waiting.
   `ZUNE_ONLY=<wallet>,<wallet>` keeps ZUNE closed to everyone else while it is tried with real money. Coins link to `ZUNE_PUBLIC_URL` forever, so that address has to keep working.
7. **Check.** `node scripts/preflight.mjs` must show nothing to fix. `node scripts/deploy.mjs verify` lets anyone compare the live code with a build.

**Watching it:** `GET /api/health` answers 503 when the background work stops; point an uptime checker at it. `ZUNE_ALERT_URL` (Discord, Slack or any webhook) gets each problem once, and once more when it is solved.

**If a key is lost:** wait for the vault's backup date (up to 380 days), then use `scripts/rescue.mjs`. It explains its plan file at the top.

**Checking the Zcash side:** `node tools/zcash-check/cases.mjs > cases.json`, then in `tools/zcash-check` run `cargo run < cases.json`. It covers every kind of transaction ZUNE makes, and ones that must be refused.

### On Fly.io, with rented connections
`hosting/fly/` runs the two machines on Fly without a Zcash node of our own. Use two Fly accounts with different logins, and different companies for the connections of each machine.
1. In each account make the app named in `server.toml` or `cosigner.toml` and a volume called `zune_data`, then set `ZUNE_KEYPASS` with `fly secrets set`: a different long password on each, kept somewhere safe as well.
2. `fly deploy . --config hosting/fly/server.toml --ha=false`, and the same with `cosigner.toml` in the other account. There must only ever be one of each. The first start makes that machine's keys, prints the public halves in its log and waits.
3. Make `shared.json` as in step 3 above and set its text as `ZUNE_SHARED_JSON` on both, with the other settings listed at the top of each file. They restart and begin.
4. `fly ssh console -C "node hosting/fly/start.mjs check"` runs the checks. Copy each machine's locked `keys.json` somewhere safe; the disks also keep 14 days of snapshots.

`test/fly.test.mjs` runs both machines this way and crashes each one while coins cross. On 24 December 2026 both machines were built and started on Fly from these files, made their keys, kept them across restarts, and the main one could reach the second. Not tried yet: running for real there, and rented Zcash and Solana connections.

ZUNE asks the chains only when something changed. With three coins nobody trades, that is about 0.5 million Solana and 0.4 million Zcash requests a month at `ZUNE_TICK=10000`. Trades and visitors add Solana requests. The first start also reads every Zcash block since rune names began, once on each machine.

### The domain
The hosting files expect `usezune.xyz` (homepage, docs) and `app.usezune.xyz` (app). At the domain's DNS page add three A records to the server's public IP: `@`, `www` and `app`, and remove any parking record on `@`. Caddy then gets the certificates itself. Coins link to `ZUNE_PUBLIC_URL` forever, so do not change it after the first real launch.

## Settings
Safety: `ZUNE_KEY_PASS_FILE` locks the key file and is required for real money. `ZUNE_BACKUP` is the folder for hourly database copies (the last 72 are kept). `ZUNE_ALERT_URL` gets alerts. Play-money switches refuse to run against any real network.
Server: `ZUNE_DATA`, `ZUNE_SHARED`, `ZUNE_SOLANA_RPC`, `ZUNE_ZCASH_RPC` (+ `_USER`, `_PASS`), `ZUNE_ZCASH_NETWORK`, `ZUNE_COSIGNER_URL`, `ZUNE_COSIGNER_TOKEN`, `ZUNE_PUBLIC_URL`, `ZUNE_HOME_URL`, `PORT`. `ZUNE_SWAP_KEY` (a NEAR Intents key, optional). `ZUNE_JUPITER_URL` and `ZUNE_JUPITER_KEY` for SOL payments; `ZUNE_SOL=off` turns them off. Switches: `ZUNE_ZCASH_SEND=yes`, `ZUNE_ALLOW_MAINNET`.
Co-signer: `ZUNE_COSIGNER_DATA`, `ZUNE_COSIGNER_PORT`, `ZUNE_COSIGNER_HOST`, and its own `ZUNE_SHARED`, `ZUNE_SOLANA_RPC`, `ZUNE_ZCASH_RPC`. Put HTTPS in front if it is on another machine.
`node server.mjs keys` and `node cosigner.mjs keys` print the public keys that go in `ZUNE_SHARED`.

`ZUNE_SHARED` holds the public facts: `program`, `mine`, `server`, `gasPub`, `pubs`. The server's Solana wallet needs 0.0001 ZEC before mined coins open.

## Known limits
- Paying in SOL depends on Jupiter. Its free service allows few requests, so get a key before going public. In play mode a stand-in does the swap at a fixed price; `node scripts/check-jupiter.mjs` runs real Jupiter routes on the copied Solana while `npm run dev` is up. Routes through market makers that need live prices can't be run there.
- The SOL and ZEC swap may move 0.5%, and what it does not use stays in the wallet as ZEC.
- NEAR Intents can stop quoting. On 23 December 2026 it refused every pair we asked for, without saying why, and quoted again later that day. It may want a key (`ZUNE_SWAP_KEY`). The site then says so and starts nothing.
- Swaps were tested against the real service for prices only, never with money. Nobody has checked that it really pays into a Zcash wallet's Zero balance.
- Raydium's own graduation step can only be run by Raydium, so it was imitated in tests.
- Zero mode moves runes in and out with two keys, not with a Zcash light client on Solana.
- A mined round's share must be counted within 600 rounds. ZUNE does this for everyone; if ZUNE is gone, anyone can.
- NEAR Intents sees both ends of a swap, so a private launch is not hidden from it.
- On 24 December 2026 these passed on a real Zcash node, Zebra 8.0.1, running a private chain with the NU8 rules: the whole app, Zero mode, mined coins, the two Fly machines crashing mid-bridge, every bridge test and the lost-key rescue. The public Zcash networks, with other people's nodes and real waiting times, have not been tried; syncing the public test network needs well over 50 GB. To repeat it: run Zebra on Regtest with every upgrade at block 1, mine to the address `minerAddress()` gives in `test/lib/node-chain.mjs`, then `ZUNE_TEST_NODE=http://127.0.0.1:18345 node --test --test-concurrency=1` with `test/full.test.mjs`, `api-zero`, `api-mined`, `fly`, `engine` and `node`.
- The Zcash node needs its address index on. Public Solana endpoints are too slow for holder payouts.
- One payout is on its way per coin at a time, roughly one per Zcash block. Zcash makes a block every 25 seconds since NU7; ZUNE waits for 30 of them, about 12 minutes, before it counts anything there as final.
- A shared maker fee passes through ZUNE's fee wallet before it is paid out.
- Holder payouts count wallets on Solana, not runes held on Zcash.
- The guardian can cancel every proposed key change, so pick someone trusted.
- Key files are locked with a password, but a running server holds its keys in memory. A hardware or managed key service would be safer.
- The bridge never releases more than was paid out. ZUNE and the co-signer together could still misuse coins that were paid out, so keep them truly independent.
