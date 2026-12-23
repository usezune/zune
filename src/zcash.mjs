// Zcash transparent transactions (version 5, ZIP 225 / ZIP 244) and addresses. Nothing here talks to a network.
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { bytesToHex, hexToBytes, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';

export const hex = bytesToHex, unhex = hexToBytes, cat = concatBytes, utf8 = utf8ToBytes;
export { sha256 };
export const hash160 = (b) => ripemd160(sha256(b));
export const NETWORKS = { mainnet: { p2pkh: [0x1c, 0xb8], p2sh: [0x1c, 0xbd] }, testnet: { p2pkh: [0x1d, 0x25], p2sh: [0x1c, 0xba] } };
// Consensus branch of recent mainnet blocks. It changes at each network upgrade, so read it from a node before sending anything.
export const BRANCH = 0x42e13092;

export const le = (value, size) => { let n = BigInt(value); const out = new Uint8Array(size); for (let i = 0; i < size; i++) { out[i] = Number(n & 255n); n >>= 8n; } if (n) throw new Error('number too large'); return out; };
const compact = (n) => (n < 253 ? Uint8Array.of(n) : n < 65536 ? cat(Uint8Array.of(253), le(n, 2)) : cat(Uint8Array.of(254), le(n, 4)));
const withSize = (b) => cat(compact(b.length), b);

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58(bytes) { let n = bytes.length ? BigInt('0x' + hex(bytes)) : 0n, s = ''; for (; n; n /= 58n) s = ALPHABET[Number(n % 58n)] + s; for (const b of bytes) { if (b) break; s = '1' + s; } return s; }
export function unbase58(text) {
  let n = 0n, zeros = 0, leading = true;
  for (const ch of text) { const i = ALPHABET.indexOf(ch); if (i < 0) throw new Error('not base58'); if (leading && i === 0) zeros++; else leading = false; n = n * 58n + BigInt(i); }
  let h = n ? n.toString(16) : ''; if (h.length % 2) h = '0' + h; return cat(new Uint8Array(zeros), unhex(h));
}
const encodeAddress = (prefix, hash) => { const body = cat(Uint8Array.from(prefix), hash); return base58(cat(body, sha256(sha256(body)).slice(0, 4))); };
let NET = 'mainnet';
/** Which Zcash network addresses belong to, for this whole process. */
export const useNetwork = (n) => { if (!NETWORKS[n]) throw new Error('unknown Zcash network'); NET = n; }; export const network = () => NET;
export const hashAddress = (h20, net = NET) => encodeAddress(NETWORKS[net].p2pkh, typeof h20 === 'string' ? unhex(h20) : h20);
/** The 20 bytes inside a t1 address, the only kind that can safely hold runes. */
export const t1Hash = (address, net = NET) => { const s = payTo(address, net); if (s[0] !== 0x76) throw new Error('Use a Zcash address that starts with ' + (net === 'mainnet' ? 't1' : 'tm')); return hex(s.slice(3, 23)); };
export const keyAddress = (pub, net = NET) => encodeAddress(NETWORKS[net].p2pkh, hash160(pub));
export const scriptAddress = (redeem, net = NET) => encodeAddress(NETWORKS[net].p2sh, hash160(redeem));
/** The output script for a t-address. Throws on a bad checksum or an address of another network. */
export function payTo(address, net = NET) {
  const b = unbase58(String(address)); if (b.length !== 26 || hex(sha256(sha256(b.slice(0, 22))).slice(0, 4)) !== hex(b.slice(22))) throw new Error('not a valid Zcash t-address');
  const is = (p) => b[0] === p[0] && b[1] === p[1], h = b.slice(2, 22);
  if (is(NETWORKS[net].p2pkh)) return cat(Uint8Array.of(0x76, 0xa9, 20), h, Uint8Array.of(0x88, 0xac));
  if (is(NETWORKS[net].p2sh)) return cat(Uint8Array.of(0xa9, 20), h, Uint8Array.of(0x87)); throw new Error('address belongs to another network');
}

export function push(data) { if (data.length < 1 || data.length > 520) throw new Error('bad push size'); return data.length <= 75 ? cat(Uint8Array.of(data.length), data) : data.length < 256 ? cat(Uint8Array.of(0x4c, data.length), data) : cat(Uint8Array.of(0x4d), le(data.length, 2), data); }
/** All data pushes of a script made only of pushes, or null. */
export function pushes(script) { const out = []; for (let i = 0; i < script.length;) { let n = script[i++]; if (n === 0x4c) n = script[i++]; else if (n === 0x4d) { n = script[i] | (script[i + 1] << 8); i += 2; } else if (n > 75) return null; if (i + n > script.length) return null; out.push(script.slice(i, i + n)); i += n; } return out; }

const outpoint = (x) => cat(unhex(x.txid).reverse(), le(x.vout, 4)), output = (o) => cat(le(o.value, 8), withSize(o.script));
const HEAD = 0x80000005, GROUP = 0x26a7270a;
export function serialize(tx) { return cat(le(HEAD, 4), le(GROUP, 4), le(tx.branch, 4), le(tx.lock ?? 0, 4), le(tx.expiry, 4), compact(tx.vin.length), ...tx.vin.map((x) => cat(outpoint(x), withSize(x.script ?? new Uint8Array()), le(x.seq ?? 0xffffffff, 4))), compact(tx.vout.length), ...tx.vout.map(output), new Uint8Array(3)); }
export function parse(raw) {
  const b = typeof raw === 'string' ? unhex(raw) : raw; let at = 0;
  const take = (n) => { if (at + n > b.length) throw new Error('transaction is cut off'); return b.slice(at, (at += n)); }, num = (n) => take(n).reduceRight((v, x) => v * 256n + BigInt(x), 0n), u32 = () => Number(num(4)), size = () => { const x = take(1)[0]; return x < 253 ? x : Number(num({ 253: 2, 254: 4, 255: 8 }[x])); };
  if (u32() !== HEAD || u32() !== GROUP) throw new Error('not a version 5 transaction');
  const tx = { branch: u32(), lock: u32(), expiry: u32(), vin: [], vout: [] };
  for (let n = size(); n--;) tx.vin.push({ txid: hex(take(32).reverse()), vout: u32(), script: take(size()), seq: u32() });
  for (let n = size(); n--;) tx.vout.push({ value: num(8), script: take(size()) });
  if (size() || size() || size()) throw new Error('transaction has shielded parts'); if (at !== b.length) throw new Error('extra bytes'); return tx;
}
const tagged = (tag, data) => blake2b(data, { dkLen: 32, personalization: typeof tag === 'string' ? utf8(tag) : tag });
function digest(tx, signing) {
  const prevouts = tagged('ZTxIdPrevoutHash', cat(...tx.vin.map(outpoint))), sequence = tagged('ZTxIdSequencHash', cat(...tx.vin.map((x) => le(x.seq ?? 0xffffffff, 4)))), outputs = tagged('ZTxIdOutputsHash', cat(...tx.vout.map(output)));
  let transparent = [prevouts, sequence, outputs];
  if (signing) { const { index, coins } = signing, c = coins[index], x = tx.vin[index]; if (coins.length !== tx.vin.length) throw new Error('need every coin being spent');
    transparent = [Uint8Array.of(1), prevouts, tagged('ZTxTrAmountsHash', cat(...coins.map((k) => le(k.value, 8)))), tagged('ZTxTrScriptsHash', cat(...coins.map((k) => withSize(k.script)))), sequence, outputs, tagged('Zcash___TxInHash', cat(outpoint(x), le(c.value, 8), withSize(c.script), le(x.seq ?? 0xffffffff, 4)))]; }
  return tagged(cat(utf8('ZcashTxHash_'), le(tx.branch, 4)), cat(tagged('ZTxIdHeadersHash', cat(le(HEAD, 4), le(GROUP, 4), le(tx.branch, 4), le(tx.lock ?? 0, 4), le(tx.expiry, 4))), tagged('ZTxIdTranspaHash', cat(...transparent)), tagged('ZTxIdSaplingHash', new Uint8Array()), tagged('ZTxIdOrchardHash', new Uint8Array())));
}
export const txid = (tx) => hex(digest(tx).reverse());
export const sighash = (tx, index, coins) => digest(tx, { index, coins });
export const publicKey = (secret) => secp256k1.getPublicKey(secret, true), newKey = () => secp256k1.utils.randomSecretKey();
/** A script signature: DER plus the SIGHASH_ALL byte. */
export const signInput = (tx, index, coins, secret) => cat(secp256k1.sign(sighash(tx, index, coins), secret, { prehash: false, format: 'der' }), Uint8Array.of(1));
export const checkInput = (tx, index, coins, sig, pub) => { try { return sig.at(-1) === 1 && secp256k1.verify(sig.slice(0, -1), sighash(tx, index, coins), pub, { prehash: false, format: 'der', lowS: false }); } catch { return false; } };
/** ZIP 317 fee. sizes: bytes of each finished input. */
export const fee317 = (inputBytes, tx) => 5000n * BigInt(Math.max(2, Math.ceil(inputBytes / 150), Math.ceil(tx.vout.reduce((n, o) => n + output(o).length, 0) / 34)));
