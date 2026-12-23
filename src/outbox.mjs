// Sends each Solana transaction once. It is saved before it is sent; after a crash the same one is looked up or sent again, never a second one beside it.
import { base58 } from './zcash.mjs';
export class Outbox {
  constructor(db, connection) { this.db = db; this.c = connection; db.exec('create table if not exists outbox(key text primary key, sig text, raw blob, last int, state text)'); }
  row(key) { return this.db.prepare('select * from outbox where key=?').get(key) ?? null; }
  /** build(blockhash) -> signed Transaction. Returns 'done' or 'pending'. Throws, and forgets it, if the chain rejected it. */
  async once(key, build) { const old = this.row(key); if (old?.state === 'done') return 'done';
    if (old) { const s = (await this.c.getSignatureStatuses([old.sig], { searchTransactionHistory: true })).value[0]; if (s?.confirmationStatus === 'finalized') { if (s.err) { this.forget(key); throw new Error('Solana refused ' + key + ': ' + JSON.stringify(s.err)); } this.db.prepare("update outbox set state='done', raw=null where key=?").run(key); return 'done'; } if (s) return 'pending'; if ((await this.c.getBlockHeight('finalized')) <= old.last) { await this.c.sendRawTransaction(Buffer.from(old.raw), { skipPreflight: true }).catch(() => {}); return 'pending'; } this.forget(key); }
    const { blockhash, lastValidBlockHeight } = await this.c.getLatestBlockhash('confirmed'), t = await build(blockhash); const v0 = 'version' in t; if (v0 ? t.signatures.some((s) => s.every((b) => b === 0)) : !t.verifySignatures()) throw new Error('missing signature on ' + key); const raw = t.serialize(), sig = base58(v0 ? t.signatures[0] : t.signature); this.db.prepare("insert into outbox values(?,?,?,?,'sent')").run(key, sig, raw, lastValidBlockHeight);
    try { await this.c.sendRawTransaction(raw, { preflightCommitment: 'confirmed' }); } catch (e) { if (e.logs || /custom program error|simulation failed/i.test(e.message)) this.forget(key); throw e; } return 'pending'; }
  forget(key) { this.db.prepare('delete from outbox where key=?').run(key); }
}
