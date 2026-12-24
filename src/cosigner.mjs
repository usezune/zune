// The second key. It never takes ZUNE's word for anything: it reads Solana and Zcash itself, rebuilds the exact transaction, and signs only that.
// It keeps no memory of its own, so a restart can't make it forget. What was approved, paid or refunded is written on Solana, once, by both keys.
import w3 from '@solana/web3.js'; import * as spl from '@solana/spl-token'; import http from 'node:http'; import { timingSafeEqual, createHash } from 'node:crypto';
import * as z from './zcash.mjs'; import * as v from './vault.mjs'; import { ata, tokenAccountIx } from './bridge.mjs'; export { ata, tokenAccountIx };
const { PublicKey, Transaction } = w3; const no = (m) => { throw Object.assign(new Error(m), { refused: true }); };
/** How many Zcash blocks count as final. Since the NU7 upgrade a block comes every 25 seconds, so 30 is about 12 minutes. The pretend Zcash can't undo blocks, so 10 is enough there. */
export const DEEP = process.env.ZUNE_ZCASH_PRETEND === '1' ? 10 : 30, MAX_AT = 400 * 86400, WINDOW = 200;
/** Both keys build a Solana transaction the same way, so their signatures fit together. */
export const solanaTx = (ixs, server, blockhash) => { const t = new Transaction().add(...ixs); t.feePayer = new PublicKey(server); t.recentBlockhash = blockhash; return t; };

export class CoSigner {
  #zec; #sol;
  /** pubs: { ours, co, offline } public keys; gasPub: where ZUNE's fee money sits; server: ZUNE's Solana key. */
  constructor({ zcashKey, solanaKey, pubs, gasPub, server, bridge, chain, ledger, names, deep = DEEP, maxCapPercent = 20, now = () => Math.floor(Date.now() / 1000) }) { this.#zec = zcashKey; this.#sol = solanaKey; Object.assign(this, { pubs, gasPub, server, bridge, chain, ledger, names, deep, maxCapPercent, now }); if (z.hex(z.publicKey(zcashKey)) !== z.hex(pubs.co)) throw new Error('wrong co-signer key'); }
  #solSign(ixs, blockhash) { const t = solanaTx(ixs, this.server, blockhash); t.partialSign(this.#sol); return t.signatures.find((s) => s.publicKey.equals(this.#sol.publicKey)).signature.toString('base64'); }
  get #me() { return this.#sol.publicKey; }
  /** Who this is and what it can see, for the check before going live. */
  async about() { return { co: z.hex(z.publicKey(this.#zec)), cosigner: this.#me.toBase58(), program: this.bridge.id.toBase58(), zcashHeight: await this.chain.height(), solana: await this.bridge.c.getGenesisHash() }; }
  async #coin(mint) { const c = await this.bridge.read('coin', this.bridge.coin(mint), 'finalized'); return c ?? no('coin is not on the bridge'); }
  async #rune(coin) { if (!coin.linked) no('coin has no rune yet'); const etch = await this.chain.idAt(Number(coin.runeBlock), coin.runeTx); return { id: `${coin.runeBlock}:${coin.runeTx}`, etch: etch ?? no('rune not found on Zcash'), supply: v.SUPPLY }; }
  #dateOk(at) { const n = this.now(); if (!(at > n + 180 * 86400 && at < n + MAX_AT)) no('backup date is out of range'); }
  async #deepTx(txid) { const t = await this.chain.tx(txid); if (!t?.height || (await this.chain.height()) - t.height + 1 < this.deep) no('not final on Zcash yet'); return t; }
  /** move: { locks: [{ txid, vout, at, owner? }], gas: [{ txid, vout, value }], at, expiry } */
  async #plan(mint, coin, move, pay) {
    const rune = await this.#rune(coin), h = await this.chain.height(); if (!(move.expiry > h && move.expiry <= h + WINDOW)) no('expiry is out of range'); this.#dateOk(move.at); const locks = []; let have = 0n;
    for (const l of move.locks) { const script = l.owner ? v.depositScript(mint, l.owner, this.pubs, l.at) : v.vaultScript(mint, this.pubs, l.at), t = await this.chain.tx(l.txid), o = t?.height && z.parse(t.raw).vout[l.vout]; if (!o || z.hex(o.script) !== z.hex(v.p2shOut(script))) no('not one of this coin’s outputs'); if (l.owner && !(await this.bridge.read('receipt', this.bridge.receipt(mint, l.txid, l.vout), 'finalized'))) no('deposit was not credited yet'); have += await this.ledger.at(rune, l.txid, l.vout); locks.push({ txid: l.txid, vout: l.vout, value: o.value, script }); }
    if (pay && have < pay.amount) no('not enough of the rune in these outputs');
    return v.planMove({ locks, gas: move.gas.map((g) => ({ ...g, value: BigInt(g.value) })), gasPub: this.gasPub, vault: v.vaultScript(mint, this.pubs, move.at), pay: pay && { ...pay, runeId: rune.id }, branch: await this.chain.branch(), expiry: move.expiry });
  }
  async #request(address, status) { const r = await this.bridge.read('request', address, 'finalized'); if (!r || !status.includes(r.status)) no('request is not in the right state'); return r; }
  #pay(r) { return { to: z.hashAddress(r.zcash), amount: r.amount }; }
  /** The rune is made, final, first of its name, holds the whole supply, and sits in the two-key vault. */
  async link({ mint, ticker, chosen, mark, at, etch, blockhash }) {
    const coin = await this.#coin(mint); if (coin.linked) no('already linked'); if (coin.cap * 100n > v.SUPPLY * BigInt(this.maxCapPercent)) no('daily limit is too high'); this.#dateOk(at);
    if (coin.kind === 0) { const m = await this.bridge.c.getAccountInfo(new PublicKey(mint), 'finalized'), info = spl.unpackMint(new PublicKey(mint), m, m.owner); if (info.supply !== v.SUPPLY || info.mintAuthority || info.freezeAuthority || info.decimals !== v.DECIMALS) no('coin supply does not match the rune'); } // a Zero coin has no token: its whole supply is the pool the program opened
    const t = await this.#deepTx(etch), commit = await this.chain.tx(z.parse(t.raw).vin[0].txid), x = v.verifyRune({ raw: t.raw, commit: commit?.raw ?? no('reservation not found'), mint, ticker, chosen: chosen || undefined, mark: mark || undefined, pubs: this.pubs, backupAt: at }); if (!x.ok) no('rune failed: ' + x.checks.filter((c) => !c.ok).map((c) => c.name).join(', '));
    if (!commit.height || t.height - commit.height < v.DEPTH) no('name was not reserved long enough'); await this.names.sync(5000, this.deep - 1); if (this.names.owner(v.nameFor(mint, ticker, chosen || undefined).name) !== etch) no('name belongs to another rune');
    const id = `${t.height}:${t.index}`; if ((await this.ledger.at({ id, etch, supply: v.SUPPLY }, etch, 0)) !== v.SUPPLY) no('vault does not hold the whole supply'); return { sig: this.#solSign([this.bridge.link(this.server, this.#me, mint, id)], blockhash) };
  }
  /** Says yes on Solana to one exact Zcash transaction. Gives no Zcash signature yet. */
  async approve({ mint, request, move, blockhash }) { const r = await this.#request(request, [0]); if (r.mint !== mint) no('wrong coin'); const p = await this.#plan(mint, await this.#coin(mint), move, this.#pay(r)); return { sig: this.#solSign([this.bridge.approve(this.server, this.#me, mint, request, z.txid(p.tx), move.expiry)], blockhash) }; }
  /** The Zcash signatures, only for the transaction Solana already shows as approved. */
  async payout({ mint, request, move }) { const r = await this.#request(request, [1]); if (r.mint !== mint) no('wrong coin'); const p = await this.#plan(mint, await this.#coin(mint), move, this.#pay(r)); if (z.txid(p.tx) !== r.txid) no('not the approved transaction'); return { sigs: v.signLocks(p, this.#zec).map(z.hex) }; }
  /** Gathers deposits or renews the backup date. Everything stays in the vault. */
  async tidy({ mint, move }) { const p = await this.#plan(mint, await this.#coin(mint), move, null); return { sigs: v.signLocks(p, this.#zec).map(z.hex) }; }
  async sent({ mint, request, blockhash }) { const r = await this.#request(request, [1]); if (r.mint !== mint) no('wrong coin'); await this.#deepTx(r.txid); return { sig: this.#solSign([this.bridge.sent(this.server, this.#me, mint, request)], blockhash) }; }
  async refund({ mint, request, blockhash }) { const r = await this.#request(request, [1]); if (r.mint !== mint) no('wrong coin'); await this.#rune(await this.#coin(mint)).then((x) => this.#deepTx(x.etch)); // proves this Zcash source can find old transactions, so "not there" means something
    if ((await this.chain.height()) <= r.expiry + this.deep) no('the payout could still land'); if ((await this.chain.tx(r.txid))) no('the payout is on Zcash'); return { sig: this.#solSign(await this.bridge.refundIxs(this.server, this.#me, await this.#coin(mint), request, r), blockhash) }; }
  async release({ mint, owner, at, txid, vout, blockhash }) { const coin = await this.#coin(mint), rune = await this.#rune(coin), t = await this.#deepTx(txid), o = z.parse(t.raw).vout[vout]; if (!o || z.hex(o.script) !== z.hex(v.p2shOut(v.depositScript(mint, owner, this.pubs, at)))) no('not this holder’s deposit address'); const amount = await this.ledger.at(rune, txid, vout); if (amount <= 0n) no('no rune in that deposit'); return { sig: this.#solSign(await this.bridge.releaseIxs(this.server, this.#me, coin, { txid, vout, amount, owner }), blockhash) }; }
}
const OPS = ['about', 'link', 'approve', 'payout', 'tidy', 'sent', 'refund', 'release'], same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
/** Puts a CoSigner behind HTTP. The token only keeps strangers from wasting its time; safety comes from the checks above. */
export const serve = (signer, { port, token, host = '127.0.0.1' }) => new Promise((ok) => { const s = http.createServer(async (q, r) => { const send = (c, x) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(x)); }; try { if (q.method !== 'POST' || !same(q.headers.authorization ?? '', 'Bearer ' + token)) return send(403, { error: 'no' }); const op = q.url.slice(1); if (!OPS.includes(op)) return send(404, { error: 'no such thing' }); let b = ''; for await (const x of q) if ((b += x).length > 50_000) return send(413, { error: 'too large' }); send(200, await signer[op](JSON.parse(b))); } catch (e) { if (!e.refused) console.error('co-signer:', e.message); send(e.refused ? 409 : 500, { error: e.message, refused: !!e.refused }); } }).listen(port, host, () => ok(s)); });
export class RemoteCoSigner { constructor(url, token) { for (const op of OPS) this[op] = async (x) => { const r = await fetch(`${url}/${op}`, { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify(x, (_, n) => (typeof n === 'bigint' ? String(n) : n)), signal: AbortSignal.timeout(60_000) }), j = await r.json(); if (!r.ok) throw Object.assign(new Error('co-signer: ' + j.error), { refused: j.refused }); return j; }; } }
