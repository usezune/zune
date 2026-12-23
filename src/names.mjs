// Which rune names are taken, read straight from Zcash blocks. The first valid etching of a name wins; a later one is worthless, so this matters.
import * as z from './zcash.mjs'; import { decode, commitment } from './zrune.mjs';
export const START = { mainnet: 3_470_000, testnet: 4_150_000 };
export class Names {
  constructor(chain, db, from) { this.chain = chain; this.db = db; db.exec('create table if not exists names(name text primary key, txid text, height int); create table if not exists scan(id int primary key, height int)'); if (!db.prepare('select 1 from scan').get()) db.prepare('insert into scan values(1,?)').run(from - 1); }
  get height() { return this.db.prepare('select height from scan').get().height; }
  async etched(raw, height) { let tx; try { tx = z.parse(raw); } catch { return null; } const l = tx.vout.map((o) => decode(o.script, tx.vout.length)).filter(Boolean), e = l.length === 1 && !l[0].malformed && l[0].etching; if (!e?.name) return null; const redeem = z.pushes(tx.vin[0]?.script ?? new Uint8Array())?.at(-1); if (redeem?.length !== 69 || z.hex(redeem.slice(1, 33)) !== z.hex(commitment(e.name))) return null; const c = await this.chain.tx(tx.vin[0].txid); return c?.height && height - c.height >= 6 ? e.name : null; }
  /** Reads up to `most` new blocks. True when it has caught up. Stays 10 blocks back so a reorganised block can't leave a wrong name. */
  async sync(most = 200, back = 10) { const top = (await this.chain.height()) - back; for (let h = this.height + 1; h <= top && most-- > 0; h++) { for (const t of await this.chain.block(h)) { const n = await this.etched(t.raw, h); if (n) this.db.prepare('insert or ignore into names values(?,?,?)').run(n, t.txid, h); } this.db.prepare('update scan set height=?').run(h); } return this.height >= top; }
  /** Like owner, but also looks at the newest blocks, which are not saved yet because they could still change. */
  async current(name) { const saved = this.owner(name); if (saved) return saved; for (let h = this.height + 1, top = await this.chain.height(); h <= top; h++) for (const t of await this.chain.block(h)) if ((await this.etched(t.raw, h)) === name) return t.txid; return null; }
  owner(name) { return this.db.prepare('select txid from names where name=?').get(name)?.txid ?? null; }
}
