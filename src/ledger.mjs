// How much of one rune an output holds, worked out from the raw transactions by the ZRunes v1 rules. When a transaction can't be read, its runes count as zero: too low, never too high.
import * as z from './zcash.mjs'; import { decode } from './zrune.mjs';
/** [[output, amount]] for one transaction. made: what it etches of this rune. */
export function allot(tx, runeId, have, made = 0n) { const l = tx.vout.map((o) => decode(o.script, tx.vout.length)).filter(Boolean), m = l[0] ?? null, got = new Map(); let left = have + made; if (l.length > 1 || m?.malformed) return []; const give = (o, n) => { const s = tx.vout[o]?.script; left -= n; if (n && s && s[0] !== 0x6a) got.set(o, (got.get(o) ?? 0n) + n); };
  for (const e of m?.edicts ?? []) if (e.id === runeId || (made && e.id === '0:0')) give(e.output, e.amount === 0n || e.amount > left ? left : e.amount); give(m?.pointer ?? tx.vout.findIndex((o) => o.script[0] !== 0x6a), left); return [...got]; }
export class Ledger {
  #memo = new Map(); constructor(chain) { this.chain = chain; }
  /** rune: { id: 'block:index', etch: txid, supply }. Only confirmed transactions count. */
  async at(rune, txid, vout) { return (await this.of(rune, txid)).find(([o]) => o === vout)?.[1] ?? 0n; }
  async of(rune, txid, room = { n: 2000 }) { const key = rune.id + '/' + txid; if (this.#memo.has(key)) return this.#memo.get(key); if (room.n-- <= 0) throw new Error('history too long'); const t = await this.chain.tx(txid), first = Number(rune.id.split(':')[0]); if (!t?.height || t.height < first) return []; let tx; try { tx = z.parse(t.raw); } catch { return []; } if (z.txid(tx) !== txid) throw new Error('chain gave the wrong transaction');
    let have = 0n; if (txid !== rune.etch) for (const x of tx.vin) have += (await this.of(rune, x.txid, room)).find(([o]) => o === x.vout)?.[1] ?? 0n; const out = allot(tx, rune.id, have, txid === rune.etch ? rune.supply : 0n); if ((await this.chain.height()) - t.height >= 100) this.#memo.set(key, out); return out; }
}
