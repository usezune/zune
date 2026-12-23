// Talks to ZUNE's mining program. Works in a browser too: a miner's key stays with the miner and can only mine.
import w3 from '@solana/web3.js'; import { ata, tokenAccountIx } from './bridge.mjs'; import { solve, seedOf, worth, enough } from './puzzle.mjs';
const { PublicKey, SystemProgram, TransactionInstruction } = w3, P = (x) => new PublicKey(x), SLOTS = P('SysvarS1otHashes111111111111111111111111111'), TOKEN = P('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), SYS = SystemProgram.programId;
export const ROUND = 60, KEEP = 600, RESULT_FEE = 10_000;
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }, reader = (d, tag) => { d = Buffer.from(d); if (d[0] !== tag) throw new Error('not that account'); let i = 1; return { u8: () => d[i++], u32: () => d.readUInt32LE((i += 4) - 4), u64: () => d.readBigUInt64LE((i += 8) - 8), raw: () => Uint8Array.from(d.subarray(i, (i += 32))), key: () => P(d.subarray(i, (i += 32))).toBase58() }; };
export class Mine {
  constructor(connection, programId) { this.c = connection; this.id = P(programId); }
  pda(...s) { return PublicKey.findProgramAddressSync(s.map((x) => (typeof x === 'string' ? Buffer.from(x) : x.toBuffer())), this.id)[0]; }
  mine(m) { return this.pda('mine', P(m)); } rounds(m) { return this.pda('rounds', P(m)); } vault(m) { return this.pda('vault', P(m)); } miner(m, k) { return this.pda('miner', P(m), P(k)); }
  ix(tag, accounts, ...data) { return new TransactionInstruction({ programId: this.id, keys: accounts.map(([k, m = '']) => ({ pubkey: P(k), isSigner: m.includes('s'), isWritable: m.includes('w') })), data: Buffer.concat([Buffer.of(tag), ...data]) }); }
  open(payer, mint, total, feeReceiver) { return this.ix(0, [[payer, 'sw'], [mint], [this.mine(mint), 'w'], [this.rounds(mint), 'w'], [this.vault(mint), 'w'], [ata(mint, payer), 'w'], [feeReceiver], [SLOTS], [TOKEN], [SYS]], u64(total)); }
  join(key, mint, owner) { return this.ix(1, [[key, 'sw'], [this.mine(mint)], [this.miner(mint, key), 'w'], [SYS]], P(owner).toBuffer()); }
  result(key, m, { nonce, difficulty, solution }) { return this.ix(2, [[key, 'sw'], [this.mine(m.mint), 'w'], [this.rounds(m.mint)], [this.miner(m.mint, key), 'w'], [m.feeReceiver, 'w'], [SYS]], u64(nonce), u64(difficulty), Buffer.from(solution)); }
  tick(mint) { return this.ix(3, [[this.mine(mint), 'w'], [this.rounds(mint), 'w'], [SLOTS]]); }
  settle(mint, miner) { return this.ix(4, [[this.mine(mint)], [this.rounds(mint)], [miner, 'w']]); }
  claim(payer, mint, miner, owner) { return [tokenAccountIx(payer, mint, owner), this.ix(5, [[this.mine(mint)], [this.rounds(mint)], [miner, 'w'], [this.vault(mint), 'w'], [ata(mint, owner), 'w'], [TOKEN]])]; }
  leave(key, mint) { return this.ix(6, [[key, 'sw'], [this.miner(mint, key), 'w']]); }
  async read(mint, commitment = 'confirmed') { const a = await this.c.getAccountInfo(this.mine(mint), commitment); if (!a?.owner.equals(this.id)) return null; const r = reader(a.data, 1); r.u8(); r.u8(); const m = { mint: r.key(), feeReceiver: r.key(), total: r.u64(), left: r.u64(), seq: r.u32(), start: Number(r.u64()), challenge: r.raw(), difficulty: r.u64(), results: r.u32(), work: r.u64() }; let era = 0; while (era < 40 && m.left <= m.total >> BigInt(era + 1)) era++; const n = (m.total / 15_750n) >> BigInt(era); return { ...m, prize: n < m.left ? n : m.left, halvings: era }; }
  parse(d) { const r = reader(d, 2); r.u8(); return { mint: r.key(), key: r.key(), owner: r.key(), seq: r.u32(), challenge: r.raw(), nonce: r.u64(), work: r.u64(), claimable: r.u64(), total: r.u64() }; }
  async readMiner(mint, key, commitment = 'confirmed') { const a = await this.c.getAccountInfo(this.miner(mint, key), commitment); return a ? this.parse(a.data) : null; }
  async miners(mint, owner) { return (await this.c.getProgramAccounts(this.id, { commitment: 'confirmed', filters: [{ dataSize: 166 }, { memcmp: { offset: 2, bytes: String(mint) } }, ...(owner ? [{ memcmp: { offset: 66, bytes: String(owner) } }] : [])] })).map((x) => ({ address: x.pubkey.toBase58(), ...this.parse(x.account.data) })); }
}
/** Looks for one result. difficulty: what the miner aims for; at least the mine's own. Stops when `until()` says so. */
export function find({ mine, key, difficulty, nonce, until = () => false }) { const d = difficulty > mine.difficulty ? difficulty : mine.difficulty; for (let n = BigInt(nonce); !until(); n++) { const seed = seedOf({ challenge: mine.challenge, key: P(key).toBytes(), difficulty: d, nonce: n }); for (const solution of solve(seed)) if (enough(worth(seed, solution), d)) return { nonce: n, difficulty: d, solution }; } return null; }
