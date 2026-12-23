// The same tests, on a real Zcash node: a private Zebra chain ("Regtest") on this computer. Set ZUNE_TEST_NODE=http://127.0.0.1:18345.
// The node must mine to minerAddress and allow `generate`. Tests expect mine(), faucet() and h to answer at once, so those calls block.
import { execFileSync } from 'node:child_process'; import * as z from '../../src/zcash.mjs'; import { NodeChain } from '../../src/chain.mjs';
const secret = new Uint8Array(32).fill(99), pub = z.publicKey(secret); export const minerAddress = () => z.keyAddress(pub, 'testnet');
export class TestNode extends NodeChain {
  constructor(url) { super({ url, send: true }); const i = this.now('getblockchaininfo'); if (i.chain !== 'test' || i.blocks > 200_000 || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('only for a private test chain on this computer'); this.used = new Set(); this.h = i.blocks; this.log = []; if (this.h < 160) this.mine(160 - this.h); }
  now(method, ...params) { const j = JSON.parse(execFileSync('curl', ['-s', '-m', '60', '-H', 'content-type: application/json', '--data-binary', '@-', this.url], { input: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), maxBuffer: 1e9 })); if (j.error) throw Object.assign(new Error(`${method}: ${j.error.message}`), { code: j.error.code }); return j.result; }
  mine(n = 1) { this.now('generate', n); return (this.h = this.now('getblockcount')); }
  /** Gives test ZEC from a mined block that is old enough to spend. */
  faucet(address, value) { const u = this.now('getaddressutxos', { addresses: [minerAddress()] }).find((x) => x.height <= this.h - 101 && !this.used.has(x.txid) && BigInt(x.satoshis) > value + 100_000n); if (!u) throw new Error('no test ZEC is ready'); this.used.add(u.txid); const coin = { value: BigInt(u.satoshis), script: z.payTo(minerAddress(), 'testnet') }, tx = { branch: z.BRANCH, expiry: this.h + 40, vin: [{ txid: u.txid, vout: u.outputIndex }], vout: [{ value, script: z.payTo(address) }, { value: coin.value - value - 20_000n, script: coin.script }] }; tx.vin[0].script = z.cat(z.push(z.signInput(tx, 0, [coin], secret)), z.push(pub)); return this.now('sendrawtransaction', z.hex(z.serialize(tx))); }
  async send(raw) { const id = await super.send(raw), t = z.parse(raw); this.log.push({ id, ins: t.vin.length, outs: t.vout.length, bytes: raw.length / 2 }); return id; }
}
