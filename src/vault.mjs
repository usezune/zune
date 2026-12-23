// ZUNE's own rules: how a coin's rune is named, where it is kept, and the transactions that make and move it. Only builds and signs; nothing is sent.
import * as z from './zcash.mjs';
import { encode, decode, commitment, nameToNumber, display } from './zrune.mjs';
const { cat, unhex, hex } = z;
export const SUPPLY = 10n ** 15n, DECIMALS = 6, DUST = 546n, CARRY = 60_000n, DEPTH = 6, HOME = [101, 103]; // HOME: odd tags that carry the Solana address; parsers skip odd tags they don't know

export const mintBytes = (mint) => { const b = z.unbase58(String(mint)); if (b.length !== 32) throw new Error('not a Solana address'); return b; };
const TAIL = 10;
/** ZUNE + ticker + 10 letters worked out from the Solana address, so anyone can rebuild it. */
export function runeName(mint, ticker) { mintBytes(mint); const mid = String(ticker).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8); let n = BigInt('0x' + hex(z.sha256(z.utf8('zune-name-v1:' + mint)))), tail = ''; for (let i = 0; i < TAIL; i++) { tail += String.fromCharCode(65 + Number(n % 26n)); n /= 26n; } const name = 'ZUNE' + mid + tail; return { name, spacers: 8 | (mid ? 1 << (3 + mid.length) : 0) }; }

const KEPT = new Set('ZCASH BITCOIN ETHEREUM SOLANA TETHER USDT USDC METEORA ZRUNES'.split(' '));
/** A name the maker types: 4 to 26 letters, with dots or spaces between them for display. */
export function chosenName(typed) { let name = '', spacers = 0; for (const c of String(typed).trim().toUpperCase()) { if (/^[.•· ]$/.test(c)) { if (name) spacers |= 1 << (name.length - 1); } else if (/^[A-Z]$/.test(c)) name += c; else throw new Error('Use only the letters A to Z, with dots between them'); if (name.length > 26) throw new Error('A rune name has at most 26 letters'); } if (name.length < 4) throw new Error('A rune name needs at least 4 letters'); if (name.startsWith('ZUNE')) throw new Error('Names starting with ZUNE are kept for the ones ZUNE makes'); if (KEPT.has(name)) throw new Error('That name would mislead people. Pick another'); return { name, spacers: spacers & ((1 << (name.length - 1)) - 1) }; }
export const nameFor = (mint, ticker, chosen) => (chosen ? chosenName(chosen) : runeName(mint, ticker));

/** The one character wallets show beside the rune, like $ for dollars. Z unless the maker picks one. */
export function runeMark(typed) { const s = String(typed ?? '').trim(); if (!s) return 'Z'; if (!/^[\p{L}\p{N}\p{S}\p{P}]$/u.test(s) || /[\u115f\u1160\u2800\u3164\uffa0]/.test(s)) throw new Error('A symbol is one letter, sign or simple emoji'); if (s === 'ⓩ') throw new Error('That is the sign for ZEC itself. Pick another'); return s; }

const pub33 = (p) => { if (p.length !== 33 || (p[0] !== 2 && p[0] !== 3)) throw new Error('bad public key'); return p; };
export const YEAR = 365 * 86400, RENEW_FROM = YEAR / 2;
const time5 = (at) => { if (!Number.isInteger(at) || at < 1_600_000_000 || at > 0x7fffffff) throw new Error('bad backup date'); return z.le(at, 4); };
/**
 * The vault script. Normal way: ZUNE and the co-signer, always both. Backup way: only after the date `at`, any two of ZUNE, the co-signer and an offline key.
 * So no single key can ever move a rune, and losing one key does not lose the vault. The date is a time, not a block number, because Zcash's block speed changes.
 *   <mint> DROP IF 2 <ours> <co> 2 CHECKMULTISIG ELSE <at> CHECKLOCKTIMEVERIFY DROP 2 <ours> <co> <offline> 3 CHECKMULTISIG ENDIF
 */
export const lockScript = (label, { ours, co, offline }, at) => { if (label.length !== 32) throw new Error('bad label'); const k = [ours, co, offline].map(pub33); if (new Set(k.map(hex)).size !== 3) throw new Error('the three vault keys must differ'); const [a, b, c] = k.map(z.push), op = (...x) => Uint8Array.from(x); return cat(z.push(label), op(0x75, 0x63, 0x52), a, b, op(0x52, 0xae, 0x67), z.push(time5(at)), op(0xb1, 0x75, 0x52), a, b, c, op(0x53, 0xae, 0x68)); };
export const vaultScript = (mint, pubs, at) => lockScript(mintBytes(mint), pubs, at);
/** Where one holder sends one coin's rune to get the coins back on Solana. It needs both keys too. */
export const depositScript = (mint, owner, pubs, at) => { const zcash = /^z[0-9a-f]{64}$/.test(owner); return lockScript(z.sha256(cat(z.utf8(zcash ? 'zune-deposit-z1:' : 'zune-deposit-v1:'), mintBytes(mint), zcash ? unhex(owner.slice(1)) : mintBytes(owner))), pubs, at); }; // owners that are Zcash wallets have their own kind of address
/** The exact redeem script ZRunes v1 asks for. */
export const commitScript = (name, pub) => cat(z.push(commitment(name)), Uint8Array.of(0x75), z.push(pub33(pub)), Uint8Array.of(0xac));

const homeFields = (mint) => { const h = hex(mintBytes(mint)); return [[HOME[0], BigInt('0x' + h.slice(0, 32))], [HOME[1], BigInt('0x' + h.slice(32))]]; };
export const homeOf = (extra) => { const v = HOME.map((t) => extra.filter(([x]) => x === t)); return v.every((l) => l.length === 1) ? z.base58(unhex(v.map(([[, n]]) => n.toString(16).padStart(32, '0')).join(''))) : null; };
export const etchMessage = (mint, ticker, chosen, mark) => { const { name, spacers } = nameFor(mint, ticker, chosen); return encode([[2, 1], [4, nameToNumber(name)], ...(spacers ? [[6, spacers]] : []), [8, runeMark(mark).codePointAt(0)], [10, DECIMALS], [12, SUPPLY], ...homeFields(mint)]); }; // no pointer: the rest goes to the first non-data output, which is the vault

/** Zcash messages are short: the longest names leave no room for an emoji. */
export const fits = (ticker, chosen, mark) => { try { etchMessage(z.base58(new Uint8Array(32).fill(255)), ticker, chosen, mark); return true; } catch (e) { if (/limit is/.test(e.message)) return false; throw e; } };

export const p2shOut = (redeem) => cat(Uint8Array.of(0xa9, 20), z.hash160(redeem), Uint8Array.of(0x87));
export const p2pkhOut = (pub) => z.payTo(z.keyAddress(pub));
const P2PKH_IN = 148, COMMIT_IN = 184, vaultIn = (script) => 43 + 1 + 73 + 73 + 1 + z.push(script).length;
function finish(tx) { const raw = z.serialize(tx); return { tx, raw: hex(raw), txid: z.txid(tx), size: raw.length }; }

/** Step 1: locks the hidden name. coin: { txid, vout, value } at our key's address. */
export function buildCommit({ mint, ticker, chosen, mark, coin, secret, branch = z.BRANCH, expiry }) {
  const pub = z.publicKey(secret), redeem = commitScript(nameFor(mint, ticker, chosen).name, pub), message = etchMessage(mint, ticker, chosen, mark);
  const etchFee = z.fee317(COMMIT_IN, { vout: [{ value: 0n, script: new Uint8Array(23) }, { value: 0n, script: message }] }), locked = CARRY + etchFee;
  const tx = { branch, expiry, vin: [{ txid: coin.txid, vout: coin.vout }], vout: [{ value: locked, script: p2shOut(redeem) }, { value: 0n, script: p2pkhOut(pub) }] }, fee = z.fee317(P2PKH_IN, tx); tx.vout[1].value = coin.value - locked - fee; if (tx.vout[1].value < DUST) throw new Error('not enough ZEC to make a rune');
  tx.vin[0].script = cat(z.push(z.signInput(tx, 0, [{ value: coin.value, script: p2pkhOut(pub) }], secret)), z.push(pub)); return { ...finish(tx), locked, fee, redeem: hex(redeem) };
}
/** Step 2, at least 6 blocks later: makes the whole supply and puts it in the two-key vault. */
export function buildEtch({ mint, ticker, chosen, mark, commit, secret, vault, branch = z.BRANCH, expiry }) {
  const redeem = commitScript(nameFor(mint, ticker, chosen).name, z.publicKey(secret)), coins = [{ value: commit.locked, script: p2shOut(redeem) }], tx = { branch, expiry, vin: [{ txid: commit.txid, vout: 0 }], vout: [{ value: CARRY, script: p2shOut(vault) }, { value: 0n, script: etchMessage(mint, ticker, chosen, mark) }] };
  const fee = commit.locked - CARRY; if (fee < z.fee317(COMMIT_IN, tx)) throw new Error('fee too small'); tx.vin[0].script = cat(z.push(z.signInput(tx, 0, coins, secret)), z.push(redeem)); return { ...finish(tx), fee };
}
export const GIFT = 50_000n; // ZEC that leaves with a rune, enough to pay for its way back
/**
 * The one way runes leave or move between two-key scripts. Unsigned, and always the same for the same input, so each signer can rebuild it alone.
 * locks: [{ txid, vout, value, script }] two-key outputs of one coin. gas: [{ txid, vout, value }] plain ZEC at gasPub's address.
 * vault: the script everything stays in. pay: { runeId, to, amount } or null to only gather or renew.
 */
export function planMove({ locks, gas, gasPub, vault, pay = null, branch = z.BRANCH, expiry }) {
  if (!locks.length || !gas.length || locks.length + gas.length > 20) throw new Error('bad inputs'); const own = p2pkhOut(gasPub), coins = [...locks.map((x) => ({ value: x.value, script: p2shOut(x.script) })), ...gas.map((x) => ({ value: x.value, script: own }))];
  const tx = { branch, expiry, vin: [...locks, ...gas].map((x) => ({ txid: x.txid, vout: x.vout })), vout: [{ value: CARRY, script: p2shOut(vault) }] };
  if (pay) { if (pay.amount <= 0n) throw new Error('bad amount'); const to = z.payTo(pay.to); if (to[0] !== 0x76) throw new Error('only t1 addresses can hold runes safely'); if (hex(to) === hex(own)) throw new Error('that is our own address'); tx.vout.push({ value: GIFT, script: to }, { value: 0n, script: encode([[22, 0]], { id: pay.runeId, amount: pay.amount, output: 1 }) }); }
  tx.vout.push({ value: 0n, script: own }); const size = locks.reduce((n, x) => n + vaultIn(x.script), 0) + gas.length * P2PKH_IN, spent = tx.vout.reduce((n, o) => n + o.value, 0n), change = coins.reduce((n, c) => n + c.value, 0n) - spent - z.fee317(size, tx); if (change < DUST) throw new Error('not enough ZEC for the fee'); tx.vout.at(-1).value = change; return { tx, coins, scripts: locks.map((x) => x.script) };
}
/** One key's signatures for all two-key inputs of a move. */
export const signLocks = (plan, secret) => plan.scripts.map((_, i) => z.signInput(plan.tx, i, plan.coins, secret));
export function finishMove({ plan, ourSigs, coSigs, gasSecret }) { const { tx, coins, scripts } = plan; tx.vin.forEach((x, i) => { x.script = i < scripts.length ? cat(Uint8Array.of(0), z.push(ourSigs[i]), z.push(coSigs[i]), Uint8Array.of(0x51), z.push(scripts[i])) : cat(z.push(z.signInput(tx, i, coins, gasSecret)), z.push(z.publicKey(gasSecret))); }); return finish(tx); }
/** The backup way, for an emergency after the date. signers: two of { ours, co, offline } as [name, secret], in that order. */
export function buildRescue({ at, signers, gasSecret, ...move }) { const plan = planMove({ ...move, gasPub: z.publicKey(gasSecret) }), { tx, coins, scripts } = plan; tx.lock = at; for (const x of tx.vin) x.seq = 0xfffffffe; const sig = (i, s) => z.push(z.signInput(tx, i, coins, s)); tx.vin.forEach((x, i) => { x.script = i < scripts.length ? cat(Uint8Array.of(0), ...signers.map((s) => sig(i, s)), Uint8Array.of(0), z.push(scripts[i])) : cat(sig(i, gasSecret), z.push(z.publicKey(gasSecret))); }); return finish(tx); }
/** Cuts one plain coin into equal parts, so several coins can be worked on at the same time. */
export function buildSplit({ coin, parts, secret, branch = z.BRANCH, expiry }) { const pub = z.publicKey(secret), own = p2pkhOut(pub), tx = { branch, expiry, vin: [{ txid: coin.txid, vout: coin.vout }], vout: Array.from({ length: parts }, () => ({ value: 0n, script: own })) }, each = (coin.value - z.fee317(P2PKH_IN, tx)) / BigInt(parts); if (each < DUST) throw new Error('too small to split'); for (const o of tx.vout) o.value = each; tx.vin[0].script = cat(z.push(z.signInput(tx, 0, [{ value: coin.value, script: own }], secret)), z.push(pub)); return finish(tx); }
/** The holder's way back: `amount` of the rune from the holder's own address to their deposit address (to) or script (deposit). runes: outputs that hold it; gas: plain ones. */
export function buildReturn({ runes, gas = [], amount, runeId, deposit, to, secret, branch = z.BRANCH, expiry }) { const pub = z.publicKey(secret), own = p2pkhOut(pub), all = [...runes, ...gas], have = runes.reduce((n, x) => n + x.runes, 0n); if (amount <= 0n || amount > have) throw new Error('not that many runes here'); const coins = all.map((x) => ({ value: x.value, script: own })), tx = { branch, expiry, vin: all.map((x) => ({ txid: x.txid, vout: x.vout })), vout: [{ value: DUST, script: to ? z.payTo(to) : p2shOut(deposit) }, { value: 0n, script: encode([[22, 2]], { id: runeId, amount, output: 0 }) }, { value: 0n, script: own }] }; tx.vout[2].value = coins.reduce((n, c) => n + c.value, 0n) - DUST - z.fee317(all.length * P2PKH_IN, tx); if (tx.vout[2].value < DUST) throw new Error('add a little ZEC to pay the network fee'); tx.vin.forEach((x, i) => { x.script = cat(z.push(z.signInput(tx, i, coins, secret)), z.push(pub)); }); return finish(tx); }

/** Everything that can be checked about a coin's rune from the raw transaction and the two public vault keys. */
export function verifyRune({ raw, mint, ticker, chosen, mark, pubs, backupAt, commit, net }) {
  const tx = z.parse(raw), found = tx.vout.map((o) => decode(o.script, tx.vout.length)).filter(Boolean), m = found[0], e = m?.etching, want = nameFor(mint, ticker, chosen), vault = vaultScript(mint, pubs, backupAt), first = tx.vout.find((o) => o.script[0] !== 0x6a), redeem = z.pushes(tx.vin[0].script)?.at(-1), checks = [], add = (name, ok) => checks.push({ name, ok: !!ok });
  add('One valid rune message', found.length === 1 && !m.malformed && e); add('Names this Solana coin', e && homeOf(m.extra) === mint); add(chosen ? 'Name is the one the maker chose' : 'Name comes from the coin address', e?.name === want.name); add('Symbol is the one the maker chose', e?.symbol === runeMark(mark)); add('Same supply and decimals', e?.premine === SUPPLY && e?.divisibility === DECIMALS); add('Nobody can mint more', e && !e.terms); add('Whole supply is in the two-key vault', e && m.pointer === null && !m.edicts.length && first && hex(first.script) === hex(p2shOut(vault))); add('Name was reserved first', e && redeem?.length === 69 && hex(redeem.slice(0, 34)) === hex(cat(z.push(commitment(e.name)), Uint8Array.of(0x75))));
  if (commit) { const c = z.parse(commit), o = c.vout[tx.vin[0].vout]; add('Reservation is the transaction it spends', z.txid(c) === tx.vin[0].txid && o && hex(o.script) === hex(p2shOut(redeem))); add('Signature is valid', o && z.checkInput(tx, 0, [o], z.pushes(tx.vin[0].script)[0], redeem.slice(35, 68))); }
  return { ok: checks.every((c) => c.ok), checks, txid: z.txid(tx), name: e && display(e.name, e.spacers), vault: z.scriptAddress(vault, net) };
}
