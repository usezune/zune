// Talks to the ZUNE bridge program: addresses, instructions, account reading. Zero mode's part is in zero.mjs.
import w3 from '@solana/web3.js'; import * as spl from '@solana/spl-token';
const { PublicKey, SystemProgram, TransactionInstruction } = w3;
const K = { u8: 1, u32: 4, u64: 8, i64: 8, key: 32, b20: 20, b32: 32, b64: 64 };
const LAYOUT = {
  config: [1, 'bump u8, paused u8, admin key, guardian key, server key, cosigner key, feeReceiver key, fee u64, timeout i64, proposedAt i64, newAdmin key, newGuardian key, newServer key, newCosigner key, newFeeReceiver key, newFee u64, newTimeout i64'],
  coin: [2, 'bump u8, vaultBump u8, linked u8, paused u8, kind u8, mint key, runeBlock u64, runeTx u32, min u64, cap u64, day i64, outToday u64, inToday u64, seq u64, locked u64, paid u64, refunded u64, released u64, newCap u64, newCapAt i64'],
  request: [3, 'bump u8, status u8, kind u8, mint key, user key, seq u64, id u64, amount u64, zcash b20, at i64, refundAt i64, txid b32, expiry u32'],
  receipt: [4, 'bump u8, mint key, txid b32, vout u32, amount u64, recipient key, at i64'],
  pool: [5, 'bump u8, vaultBump u8, id key, maker key, makerBps u32, zuneBps u32, zec u64, runes u64, makerFees u64, zuneFees u64, makerTotal u64, trades u64'],
  balance: [6, 'bump u8, kind u8, id key, owner key, runes u64'],
  purse: [7, 'bump u8, owner b32, nonce u64'],
};
for (const k in LAYOUT) { const f = LAYOUT[k][1].split(', ').map((x) => x.split(' ')); LAYOUT[k] = { tag: LAYOUT[k][0], f, size: 1 + f.reduce((n, x) => n + K[x[1]], 0) }; }
export const STATUS = ['locked', 'approved', 'sent', 'refunded'];
export const ERRORS = [null, 'Signer', 'Account', 'Paused', 'NotLinked', 'AlreadyLinked', 'Amount', 'Limit', 'Status', 'TooEarly', 'TooLate', 'NotAZuneCoin', 'Setting', 'NothingProposed', 'Address', 'Price', 'Order'];
export function decode(kind, data) { const { tag, f, size } = LAYOUT[kind]; data = Buffer.from(data); if (data.length !== size || data[0] !== tag) throw new Error(`not a ${kind} account`); let at = 1; const out = {}; for (const [name, t] of f) { const b = data.subarray(at, (at += K[t])); out[name] = t === 'u8' ? b[0] : t === 'u32' ? b.readUInt32LE() : t === 'u64' ? b.readBigUInt64LE() : t === 'i64' ? Number(b.readBigInt64LE()) : t === 'key' ? new PublicKey(b).toBase58() : Buffer.from(b).toString('hex'); } if (kind === 'request' || kind === 'balance') { const k = kind === 'request' ? 'user' : 'owner'; if (out.kind === 1) out[k] = 'z' + new PublicKey(out[k]).toBuffer().toString('hex'); } return out; }
/** Balances in Zero mode can belong to a Zcash wallet. Such an owner is written as z + the sha256 of its public key. */
export const ownerOf = (o) => { o = String(o); return /^z[0-9a-f]{64}$/.test(o) ? { kind: 1, key: new PublicKey(Buffer.from(o.slice(1), 'hex')) } : { kind: 0, key: new PublicKey(o) }; };
export const ata = (mint, owner, program = spl.TOKEN_PROGRAM_ID) => spl.getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true, program);
export const tokenAccountIx = (payer, mint, owner, program = spl.TOKEN_PROGRAM_ID) => spl.createAssociatedTokenAccountIdempotentInstruction(new PublicKey(payer), ata(mint, owner, program), new PublicKey(owner), new PublicKey(mint), program);
const enc = (t, v) => { if (t === 'key') return new PublicKey(v).toBuffer(); if (t[0] === 'b') { const b = Buffer.from(v, 'hex'); if (b.length !== K[t]) throw new Error('bad length'); return b; } const b = Buffer.alloc(K[t]); if (t === 'u8') b[0] = v; else if (t === 'u32') b.writeUInt32LE(v); else if (t === 'u64') b.writeBigUInt64LE(BigInt(v)); else b.writeBigInt64LE(BigInt(v)); return b; };
/** Zcash ids are shown reversed; on Solana they are stored exactly as shown. */
export class Bridge {
  constructor(connection, programId) { this.c = connection; this.id = new PublicKey(programId); this.config = this.pda('config'); }
  pda(...s) { return PublicKey.findProgramAddressSync(s.map((x) => (typeof x === 'string' ? Buffer.from(x) : x instanceof PublicKey ? x.toBuffer() : x)), this.id)[0]; }
  coin(mint) { return this.pda('coin', new PublicKey(mint)); } vault(mint) { return this.pda('vault', new PublicKey(mint)); }
  request(mint, user, id) { return this.pda('request', new PublicKey(mint), new PublicKey(user), enc('u64', id)); } receipt(mint, txid, vout) { return this.pda('receipt', new PublicKey(mint), enc('b32', txid), enc('u32', vout)); }
  /** accounts: 's' signs, 'w' is written. args: [type, value]... */
  ix(tag, accounts, ...args) { return new TransactionInstruction({ programId: this.id, keys: accounts.map(([k, m = '']) => ({ pubkey: new PublicKey(k), isSigner: m.includes('s'), isWritable: m.includes('w') })), data: Buffer.concat([Buffer.of(tag), ...args.map(([t, v]) => enc(t, v))]) }); }
  #set(s) { return [['key', s.admin], ['key', s.guardian], ['key', s.server], ['key', s.cosigner], ['key', s.feeReceiver], ['u64', s.fee], ['i64', s.timeout]]; }
  init(payer, s) { return this.ix(0, [[payer, 'sw'], [this.config, 'w'], [PublicKey.findProgramAddressSync([this.id.toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'))[0]], [SystemProgram.programId]], ...this.#set(s)); }
  /** Which token program a coin uses. It can never change, so it is looked up once. */
  async program(mint) { this.programs ??= new Map(); mint = String(mint); if (!this.programs.has(mint)) { const a = await this.c.getAccountInfo(new PublicKey(mint), 'confirmed'); if (!a || ![spl.TOKEN_PROGRAM_ID, spl.TOKEN_2022_PROGRAM_ID].some((p) => p.equals(a.owner))) throw new Error('no such coin on Solana'); this.programs.set(mint, a.owner); } return this.programs.get(mint); }
  balance(id, owner) { const o = ownerOf(owner); return this.pda('balance', new PublicKey(id), Buffer.of(o.kind), o.key); }
  /** The three ways coins or runes come back to someone. Both keys build them here, so they always agree. coin: the coin's account. */
  async refundIxs(server, co, coin, address, r) { if (coin.kind === 1) return [this.ix(25, [[server, 's'], [co, 's'], [this.config], [this.coin(r.mint), 'w'], [address, 'w'], [this.balance(r.mint, r.user), 'w']])]; const p = await this.program(r.mint); return [tokenAccountIx(server, r.mint, r.user, p), this.refundBoth(server, co, r.mint, address, ata(r.mint, r.user, p), p)]; }
  async lateIxs(payer, coin, address, r) { if (coin.kind === 1) return [this.ix(24, [[this.coin(r.mint), 'w'], [address, 'w'], [this.balance(r.mint, r.user), 'w']])]; const p = await this.program(r.mint); return [tokenAccountIx(payer, r.mint, r.user, p), this.refund(r.mint, address, ata(r.mint, r.user, p), p)]; }
  async releaseIxs(server, co, coin, { txid, vout, amount, owner }) { if (coin.kind === 1) { const o = ownerOf(owner); return [this.ix(26, [[server, 'sw'], [co, 's'], [this.config], [this.coin(coin.mint), 'w'], [this.balance(coin.mint, owner), 'w'], [this.receipt(coin.mint, txid, vout), 'w'], [SystemProgram.programId]], ['b32', txid], ['u32', vout], ['u64', amount], ['u8', o.kind], ['key', o.key])]; } const p = await this.program(coin.mint); return [tokenAccountIx(server, coin.mint, owner, p), this.release(server, co, coin.mint, { txid, vout, amount, recipient: owner, to: ata(coin.mint, owner, p), program: p })]; }
  register(admin, mint, { min, cap, program = spl.TOKEN_PROGRAM_ID }) { return this.ix(1, [[admin, 'sw'], [this.config], [mint], [this.coin(mint), 'w'], [this.vault(mint), 'w'], [program], [SystemProgram.programId]], ['u64', min], ['u64', cap]); }
  link(server, co, mint, runeId) { const [b, t] = runeId.split(':'); return this.ix(2, [[server, 's'], [co, 's'], [this.config], [this.coin(mint), 'w']], ['u64', b], ['u32', Number(t)]); }
  lock({ user, mint, id, amount, zcash, feeReceiver, program = spl.TOKEN_PROGRAM_ID, from = ata(mint, user, program) }) { return this.ix(3, [[user, 'sw'], [this.config], [this.coin(mint), 'w'], [from, 'w'], [this.vault(mint), 'w'], [this.request(mint, user, id), 'w'], [feeReceiver, 'w'], [program], [SystemProgram.programId]], ['u64', id], ['u64', amount], ['b20', zcash]); }
  approve(server, co, mint, request, txid, expiry) { return this.ix(4, [[server, 's'], [co, 's'], [this.config], [this.coin(mint), 'w'], [request, 'w']], ['b32', txid], ['u32', expiry]); }
  sent(server, co, mint, request) { return this.ix(5, [[server, 's'], [co, 's'], [this.config], [this.coin(mint), 'w'], [request, 'w']]); }
  refund(mint, request, to, program = spl.TOKEN_PROGRAM_ID) { return this.ix(6, [[this.coin(mint), 'w'], [request, 'w'], [this.vault(mint), 'w'], [to, 'w'], [program]]); }
  refundBoth(server, co, mint, request, to, program = spl.TOKEN_PROGRAM_ID) { return this.ix(7, [[server, 's'], [co, 's'], [this.config], [this.coin(mint), 'w'], [request, 'w'], [this.vault(mint), 'w'], [to, 'w'], [program]]); }
  close(user, request) { return this.ix(8, [[user, 'sw'], [request, 'w']]); }
  release(server, co, mint, { txid, vout, amount, recipient, to, program = spl.TOKEN_PROGRAM_ID }) { return this.ix(9, [[server, 'sw'], [co, 's'], [this.config], [this.coin(mint), 'w'], [this.vault(mint), 'w'], [to, 'w'], [this.receipt(mint, txid, vout), 'w'], [program], [SystemProgram.programId]], ['b32', txid], ['u32', vout], ['u64', amount], ['key', recipient]); }
  pause(who, on, mint = null) { return this.ix(mint ? 11 : 10, [[who, 's'], [this.config, mint ? '' : 'w'], ...(mint ? [[this.coin(mint), 'w']] : [])], ['u8', on ? 1 : 0]); }
  propose(admin, s) { return this.ix(12, [[admin, 's'], [this.config, 'w']], ...this.#set(s)); } cancel(who) { return this.ix(13, [[who, 's'], [this.config, 'w']]); } activate(admin) { return this.ix(14, [[admin, 's'], [this.config, 'w']]); }
  limits(admin, mint, { min, cap }) { return this.ix(15, [[admin, 's'], [this.config], [this.coin(mint), 'w']], ['u64', min], ['u64', cap]); } raise(mint) { return this.ix(16, [[this.coin(mint), 'w']]); }
  async read(kind, address, commitment = 'confirmed') { const a = await this.c.getAccountInfo(new PublicKey(address), commitment); if (!a) return null; if (!a.owner.equals(this.id)) throw new Error('wrong owner'); return decode(kind, a.data); }
  async all(kind, { mint, user, commitment = 'confirmed' } = {}) { const at = kind === 'receipt' ? 2 : kind === 'request' ? 4 : kind === 'balance' ? 3 : 6, filters = [{ dataSize: LAYOUT[kind].size }]; if (mint) filters.push({ memcmp: { offset: at, bytes: mint } }); if (user) filters.push({ memcmp: { offset: kind === 'balance' ? 35 : 36, bytes: ownerOf(user).key.toBase58() } }); return (await this.c.getProgramAccounts(this.id, { commitment, filters })).filter((x) => x.account.data[0] === LAYOUT[kind].tag).map((x) => ({ address: x.pubkey.toBase58(), ...decode(kind, x.account.data) })).filter((x) => !user || (x.user ?? x.owner) === String(user)); }
}
/** The program's own error name, if a failure came from it. */
export const why = (e) => { const m = /custom program error: 0x([0-9a-f]+)/i.exec([e.message, ...(e.logs ?? e.transactionLogs ?? [])].join('\n')) ?? /"Custom":(\d+)/.exec(e.message + JSON.stringify(e.err ?? '')); return m ? ERRORS[m[0].startsWith('"') ? +m[1] : parseInt(m[1], 16)] ?? 'custom ' + m[1] : e.message; };
