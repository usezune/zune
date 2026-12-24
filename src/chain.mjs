// Zcash access. Both kinds answer the same questions: height, time, tx(txid) -> { raw, height, index } | null, utxos(address), send(raw).
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import * as z from './zcash.mjs'; import { verifyInput } from './script.mjs';

/** A Zcash node you run (Zebra or zcashd, with the address index on). Sending has to be switched on separately. */
export class NodeChain {
  constructor({ url, user, pass, send = false }) { this.url = url; this.auth = user ? 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') : null; this.maySend = send; }
  async call(method, ...params) { const r = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json', ...(this.auth && { authorization: this.auth }) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15000) }), j = await r.json(); if (j.error) throw Object.assign(new Error(`${method}: ${j.error.message}`), { code: j.error.code }); return j.result; }
  height() { return this.call('getblockcount'); }
  async branch() { return parseInt((await this.call('getblockchaininfo')).consensus.nextblock, 16); }
  async tx(txid) { let t; try { t = await this.call('getrawtransaction', txid, 1); } catch (e) { if (e.code === -5) return null; throw e; } if (!(t.height > 0)) return { raw: t.hex, height: null, index: null }; const b = await this.call('getblock', String(t.height), 1); const index = b.tx.indexOf(txid); if (index < 0) return { raw: t.hex, height: null, index: null }; return { raw: t.hex, height: t.height, index }; }
  async utxos(address) { return (await this.call('getaddressutxos', { addresses: [address] })).map((u) => ({ txid: u.txid, vout: u.outputIndex, value: BigInt(u.satoshis), height: u.height })); }
  /** Everything waiting at many addresses, as one line of text per address. One question covers 200 of them. */
  async prints(addresses) { const out = new Map(addresses.map((a) => [a, []])); for (let i = 0; i < addresses.length; i += 200) for (const u of await this.call('getaddressutxos', { addresses: addresses.slice(i, i + 200) })) { if (!out.has(u.address)) throw new Error('the Zcash node answered about another address'); out.get(u.address).push(`${u.txid}:${u.outputIndex}:${u.height}`); } return new Map([...out].map(([a, l]) => [a, l.sort().join()])); }
  async idAt(height, index) { return (await this.call('getblock', String(height), 1)).tx[index] ?? null; }
  /** Raw transactions of one block, in order. */
  async block(height) { const b = await this.call('getblock', String(height), 2); return Promise.all(b.tx.map(async (t) => (typeof t === 'string' ? { txid: t, raw: (await this.tx(t)).raw } : { txid: t.txid, raw: t.hex }))); }
  async send(raw) { if (!this.maySend) throw new Error('Sending to Zcash is switched off (ZUNE_ZCASH_SEND)'); return this.call('sendrawtransaction', raw); }
}
/** A pretend Zcash for development. It checks scripts, signatures, amounts, fees, expiry and double spends. mine() makes blocks. */
export class SimChain {
  constructor({ file = null, height = 4_000_000 } = {}) { this.file = file; this.now = 0; this.txs = new Map(); this.pool = []; this.spent = new Map(); this.h = height; if (file && existsSync(file)) { const s = JSON.parse(readFileSync(file)); this.h = s.h; this.txs = new Map(s.txs); this.pool = s.pool; this.spent = new Map(s.spent); if (existsSync(file + '.h')) this.h = Math.max(this.h, +readFileSync(file + '.h', 'utf8') || 0); } }
  save() { if (!this.file) return; writeFileSync(this.file + '.tmp', JSON.stringify({ h: this.h, txs: [...this.txs], pool: this.pool, spent: [...this.spent] })); renameSync(this.file + '.tmp', this.file); }
  async height() { return this.h; } async branch() { return z.BRANCH; } async tx(id) { return this.txs.get(id) ?? null; }
  async utxos(address) { const want = z.hex(z.payTo(address)), out = []; for (const [txid, t] of this.txs) if (t.height) z.parse(t.raw).vout.forEach((o, vout) => { if (z.hex(o.script) === want && !this.spent.has(txid + ':' + vout)) out.push({ txid, vout, value: o.value, height: t.height }); }); return out; }
  async prints(addresses) { const out = new Map(); for (const a of new Set(addresses)) out.set(a, (await this.utxos(a)).map((u) => `${u.txid}:${u.vout}:${u.height}`).sort().join()); return out; }
  async idAt(height, index) { for (const [id, t] of this.txs) if (t.height === height && t.index === index) return id; return null; }
  async block(height) { return [...this.txs].filter(([, t]) => t.height === height).sort((a, b) => a[1].index - b[1].index).map(([txid, t]) => ({ txid, raw: t.raw })); }
  faucet(address, value) { const tx = { branch: z.BRANCH, expiry: 0, vin: [{ txid: z.hex(crypto.getRandomValues(new Uint8Array(32))), vout: 0, script: new Uint8Array(1) }], vout: [{ value, script: z.payTo(address) }] }, id = z.txid(tx); this.txs.set(id, { raw: z.hex(z.serialize(tx)), height: null, index: null }); this.pool.push(id); this.save(); return id; }
  async send(raw) { const tx = z.parse(raw), id = z.txid(tx); if (this.txs.has(id)) return id; const coins = tx.vin.map((x) => { const t = this.txs.get(x.txid), o = t && z.parse(t.raw).vout[x.vout], k = x.txid + ':' + x.vout; if (!o) throw new Error('missing input ' + k); if (this.spent.has(k)) throw new Error('already spent ' + k); return o; });
    if (tx.expiry && tx.expiry <= this.h) throw new Error('expired'); if (tx.lock > 5e8 && tx.lock > (this.now || Date.now() / 1000) && tx.vin.some((x) => x.seq !== 0xffffffff)) throw new Error('not final'); if (tx.vout.filter((o) => o.script[0] === 0x6a).length > 1 || tx.vout.some((o) => o.script[0] === 0x6a ? o.script.length > 83 : o.value < 54n)) throw new Error('not standard');
    const fee = coins.reduce((n, c) => n + c.value, 0n) - tx.vout.reduce((n, o) => n + o.value, 0n), size = tx.vin.reduce((n, x) => n + 41 + x.script.length, 0); if (fee < z.fee317(size, tx)) throw new Error('fee too low'); tx.vin.forEach((_, i) => verifyInput(tx, i, coins)); for (const x of tx.vin) this.spent.set(x.txid + ':' + x.vout, id); this.txs.set(id, { raw, height: null, index: null }); this.pool.push(id); this.save(); return id; }
  mine(n = 1) { const some = this.pool.length > 0; for (; n--;) { this.h++; let index = 1; for (const id of this.pool.splice(0)) { const t = this.txs.get(id), tx = z.parse(t.raw); if (tx.expiry && tx.expiry < this.h) { this.txs.delete(id); for (const x of tx.vin) this.spent.delete(x.txid + ':' + x.vout); } else Object.assign(t, { height: this.h, index: index++ }); } } if (some) this.save(); else if (this.file) writeFileSync(this.file + '.h', String(this.h)); return this.h; }
}
