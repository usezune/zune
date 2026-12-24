// Writes the IDL (the public description) of both programs, in Anchor's format, to idl/. test/idl.test.mjs checks it against what ZUNE really sends.
//   node scripts/idl.mjs <bridge address> <mine address>
import { mkdirSync, writeFileSync } from 'node:fs'; import { pathToFileURL } from 'node:url';
const T = { key: 'pubkey', b20: { array: ['u8', 20] }, b32: { array: ['u8', 32] }, b64: { array: ['u8', 64] }, b68: { array: ['u8', 68] } }, type = (t) => T[t] ?? t, snake = (s) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const fields = (s) => (s ? s.split(', ').map((x) => { const [n, t] = x.split(' '); return { name: snake(n), type: type(t) }; }) : []), SET = 'admin key, guardian key, server key, cosigner key, feeReceiver key, fee u64, timeout i64';
/** Accounts: * signs, ! is written. */
const accounts = (s) => s.split(' ').map((x) => ({ name: snake(x.replace(/[*!]/g, '')), ...(x.includes('!') && { writable: true }), ...(x.includes('*') && { signer: true }) }));
export const BRIDGE = [
  [0, 'init', 'First settings. Only whoever may upgrade the program.', 'payer*! config! programData systemProgram', SET],
  [1, 'register', 'Add a coin. Nothing moves until both keys link it.', 'admin*! config mint coin! vault! tokenProgram systemProgram', 'min u64, cap u64'],
  [2, 'link', 'Tie a coin to its finished rune, once. Both keys.', 'server* cosigner* config coin!', 'runeBlock u64, runeTx u32'],
  [3, 'lock', 'Holder locks coins and asks for the rune on Zcash.', 'user*! config coin! userToken! vault! request! feeReceiver! tokenProgram systemProgram', 'id u64, amount u64, zcash b20'],
  [4, 'approve', 'This exact Zcash transaction pays the request. Both keys.', 'server* cosigner* config coin! request!', 'txid b32, expiry u32'],
  [5, 'sent', 'The payout is final on Zcash. Both keys.', 'server* cosigner* config coin! request!', ''],
  [6, 'refundLate', 'Anyone: a request nobody approved in time goes back to its holder.', 'coin! request! vault! userToken! tokenProgram', ''],
  [7, 'refundBoth', 'A payout that never landed goes back to its holder. Both keys.', 'server* cosigner* config coin! request! vault! userToken! tokenProgram', ''],
  [8, 'closeRequest', 'Holder closes a finished request and gets its rent back.', 'user*! request!', ''],
  [9, 'release', 'A rune deposit is final on Zcash, unlock the coins. Each deposit once. Both keys.', 'server*! cosigner* config coin! vault! to! receipt! tokenProgram systemProgram', 'txid b32, vout u32, amount u64, recipient key'],
  [10, 'pause', 'Pause everything (guardian or admin) or start again (admin).', 'who* config!', 'on u8'],
  [11, 'pauseCoin', 'The same for one coin.', 'who* config coin!', 'on u8'],
  [12, 'propose', 'Propose new settings. Public for 48 hours first.', 'admin* config!', SET],
  [13, 'cancel', 'Drop the proposal. Admin or guardian.', 'who* config!', ''],
  [14, 'activate', 'Put a proposal in force after 48 hours. The new admin signs.', 'admin* config!', ''],
  [15, 'limits', 'A coin’s limits. Lower at once, higher after 48 hours.', 'admin* config coin!', 'min u64, cap u64'],
  [16, 'raise', 'Anyone: put a raised limit in force after 48 hours.', 'coin!', ''],
  [20, 'zeroOpen', 'Zero mode: open a pool with the whole supply in it.', 'user*! server* config id* coin! pool! vault! zecMint tokenProgram systemProgram', 'min u64, cap u64, dear u8, maker key'],
  [21, 'zeroBuy', 'Buy runes with ZEC.', 'user*! config coin pool! vault! userZec! balance! tokenProgram systemProgram', 'amount u64, least u64'],
  [22, 'zeroSell', 'Sell runes for ZEC.', 'user*! config coin pool! vault! userZec! balance! tokenProgram systemProgram', 'amount u64, least u64'],
  [23, 'zeroOut', 'Take runes out to Zcash.', 'user*! config coin! balance! request! feeReceiver! systemProgram', 'id u64, amount u64, zcash b20'],
  [24, 'zeroRefundLate', 'Anyone: a request nobody approved in time goes back into its balance.', 'coin! request! balance!', ''],
  [25, 'zeroRefundBoth', 'A payout that never landed goes back into its balance. Both keys.', 'server* cosigner* config coin! request! balance!', ''],
  [26, 'zeroRelease', 'Runes came back from Zcash. Both keys.', 'server*! cosigner* config coin! balance! receipt! systemProgram', 'txid b32, vout u32, amount u64, kind u8, owner key'],
  [27, 'zeroFees', 'Anyone: pay the collected fees to the maker (0) or to ZUNE (1).', 'config coin pool! vault! to! tokenProgram', 'who u8'],
  [28, 'openPurse', 'Anyone: open the purse of a Zcash wallet.', 'payer*! purse! systemProgram', 'owner b32'],
  [29, 'order', 'Anyone brings an order signed by a Zcash wallet. It works once.', 'relay*! config coin! pool! vault! purse! purseZec! balance! request to tokenProgram systemProgram', 'recid u8, signature b64, action u8, amount u64, least u64, to b32, nonce u64, until i64'],
  [30, 'closeZcashRequest', 'The server closes a Zcash wallet’s finished request.', 'server*! config request!', '']];
export const MINE = [
  [0, 'open', 'Open a mine and fill it. The coin’s supply must be fixed.', 'payer*! mint mine! rounds! vault! source! feeReceiver slotHashes tokenProgram systemProgram', 'total u64'],
  [1, 'join', 'A key that can only mine, and the wallet its coins go to.', 'key*! mine miner! systemProgram', 'owner key'],
  [2, 'result', 'Bring a mining result.', 'key*! mine! rounds miner! feeReceiver! systemProgram', 'nonce u64, difficulty u64, solution b68'],
  [3, 'tick', 'Anyone: end a round after its minute.', 'mine! rounds! slotHashes', ''],
  [4, 'settle', 'Anyone: count a finished round.', 'mine rounds miner!', ''],
  [5, 'claim', 'Anyone: pay a miner’s coins to its wallet.', 'mine rounds miner! vault! to! tokenProgram', ''],
  [6, 'leave', 'Done mining: the key gets its rent back.', 'key*! miner!', '']];
export const BRIDGE_ACCOUNTS = { Config: [1, `bump u8, paused u8, ${SET}, proposedAt i64, newAdmin key, newGuardian key, newServer key, newCosigner key, newFeeReceiver key, newFee u64, newTimeout i64`], Coin: [2, 'bump u8, vaultBump u8, linked u8, paused u8, kind u8, mint key, runeBlock u64, runeTx u32, min u64, cap u64, day i64, outToday u64, inToday u64, seq u64, locked u64, paid u64, refunded u64, released u64, newCap u64, newCapAt i64'], Request: [3, 'bump u8, status u8, kind u8, mint key, user key, seq u64, id u64, amount u64, zcash b20, at i64, refundAt i64, txid b32, expiry u32'], Receipt: [4, 'bump u8, mint key, txid b32, vout u32, amount u64, recipient key, at i64'], Pool: [5, 'bump u8, vaultBump u8, id key, maker key, makerBps u32, zuneBps u32, zec u64, runes u64, makerFees u64, zuneFees u64, makerTotal u64, trades u64'], Balance: [6, 'bump u8, kind u8, id key, owner key, runes u64'], Purse: [7, 'bump u8, owner b32, nonce u64'] };
export const MINE_ACCOUNTS = { Mine: [1, 'bump u8, vaultBump u8, mint key, feeReceiver key, total u64, left u64, seq u32, start i64, challenge b32, difficulty u64, results u32, work u64'], Miner: [2, 'bump u8, mint key, key key, owner key, seq u32, challenge b32, nonce u64, work u64, claimable u64, total u64'] };
const BAD = { signer: 'A needed signature is missing', account: 'Wrong account', paused: 'Paused', not_linked: 'The coin has no finished rune yet', already_linked: 'Already linked', amount: 'Amount out of range', limit: 'Daily limit reached', status: 'The request is in another state', too_early: 'Too early', too_late: 'Too late', not_a_zune_coin: 'Not a fixed-supply coin ZUNE accepts', setting: 'Setting not allowed', nothing_proposed: 'Nothing is proposed', address: 'Bad Zcash address', price: 'The price moved too far', order: 'The signed order is not valid', coin: 'Not a coin this mine accepts', proof: 'The mining result is wrong', difficulty: 'Too easy', nonce: 'Already used', nothing: 'Nothing to do' };
const errors = (s) => s.split(' ').map((name, i) => ({ code: i + 1, name, msg: BAD[name] })), FIXED = { system_program: '11111111111111111111111111111111', slot_hashes: 'SysvarS1otHashes111111111111111111111111111' };
export function idl(address, name, about, ixs, accs, errs) { return { address, metadata: { name, version: '0.1.0', spec: '0.1.0', description: about }, instructions: ixs.map(([tag, n, docs, a, args]) => ({ name: snake(n), docs: [docs], discriminator: [tag], accounts: accounts(a).map((x) => (FIXED[x.name] ? { ...x, address: FIXED[x.name] } : x)), args: fields(args) })), accounts: Object.entries(accs).map(([n, [tag]]) => ({ name: n, discriminator: [tag] })), errors: errors(errs), types: Object.entries(accs).map(([n, [, f]]) => ({ name: n, type: { kind: 'struct', fields: fields(f) } })) }; }
export const both = (bridge, mine) => ({ zune_bridge: idl(bridge, 'zune_bridge', 'Locks a coin on Solana while its rune is out on Zcash. Zero mode trades the rune itself.', BRIDGE, BRIDGE_ACCOUNTS, 'signer account paused not_linked already_linked amount limit status too_early too_late not_a_zune_coin setting nothing_proposed address price order'), zune_mine: idl(mine, 'zune_mine', 'Coins that can only be found by mining.', MINE, MINE_ACCOUNTS, 'signer account coin too_early proof difficulty nonce nothing') });
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { const [b, m] = process.argv.slice(2); if (!m) { console.log('Usage: node scripts/idl.mjs <bridge address> <mine address>'); process.exit(1); } mkdirSync('idl', { recursive: true }); for (const [n, x] of Object.entries(both(b, m))) { writeFileSync(`idl/${n}.json`, JSON.stringify(x, null, 2) + '\n'); console.log(`idl/${n}.json: ${x.instructions.length} instructions, ${x.accounts.length} accounts`); } }
