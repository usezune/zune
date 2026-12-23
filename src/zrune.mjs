// ZRunes v1 messages, written from the published specification (docs-zerdinals-and-zrunes, protocols/zrunes-v1).
import { cat, sha256, utf8, le } from './zcash.mjs';
const TOP = 1n << 128n, U32 = 1n << 32n, MAX = 79;
export class Malformed extends Error {}
const bad = (why) => { throw new Malformed(why); };

export function varint(value) { let n = BigInt(value); if (n < 0n || n >= TOP) throw new Error('out of range'); const out = []; do { const b = Number(n & 127n); n >>= 7n; out.push(n ? b | 128 : b); } while (n); return out; }
function reader(bytes) { let i = 0; return { more: () => i < bytes.length, next() { let v = 0n; for (let k = 0; k < 19; k++) { if (i >= bytes.length) bad('truncated'); const b = bytes[i++]; v |= BigInt(b & 127) << BigInt(7 * k); if (!(b & 128)) { if (k && !b) bad('number not in shortest form'); if (v >= TOP) bad('number too large'); return v; } } bad('number too long'); } }; }

export function nameToNumber(name) { if (!/^[A-Z]{4,26}$/.test(name)) throw new Error('a name is 4 to 26 letters, A to Z'); let v = 0n; for (const c of name) v = v * 26n + BigInt(c.charCodeAt(0) - 64); return v - 1n; }
export function numberToName(value) { let v = BigInt(value) + 1n, s = ''; while (v > 0n) { v -= 1n; s = String.fromCharCode(65 + Number(v % 26n)) + s; v /= 26n; } return s; }
export const display = (name, spacers) => [...name].map((c, i) => (i < name.length - 1 && (spacers >> i) & 1 ? c + '•' : c)).join('');
export const commitment = (name) => sha256(cat(utf8('ZRN1-ETCH'), le(nameToNumber(name), 16)));

const TERMS = [14n, 16n, 18n, 20n], ETCH_ONLY = [4n, 6n, 8n, 10n, 12n];
/** null: no message. Otherwise { malformed } or the decoded message. `outputs`: how many outputs the transaction has. */
export function decode(script, outputs = Infinity) {
  if (script[0] !== 0x6a || script[1] !== 0x5e) return null;
  try {
    const data = []; for (let i = 2; i < script.length;) { let n = script[i++]; if (n === 0x4c) { if (i >= script.length) bad('truncated push'); n = script[i++]; } else if (n < 1 || n > 75) bad('not a data push'); if (i + n > script.length) bad('truncated push'); data.push(...script.slice(i, i + n)); i += n; }
    const r = reader(data), f = new Map(), extra = [], edicts = [];
    while (r.more()) { const tag = r.next();
      if (tag === 0n) { let block = 0n, tx = 0n; while (r.more()) { if (edicts.length === 16) bad('too many edicts'); const db = r.next(), t = r.next(), amount = r.next(), out = r.next(), pb = block, pt = tx; block += db; tx = db ? t : tx + t; if (block >= U32 || tx >= U32) bad('edict id too large'); if (edicts.length && !(block > pb || (block === pb && tx > pt))) bad('edicts not ascending'); if (out >= U32 || Number(out) >= outputs) bad('edict output does not exist'); edicts.push({ id: `${block}:${tx}`, amount, output: Number(out) }); } break; }
      if (tag === 24n) { if (f.has(tag)) bad('tag twice'); f.set(tag, [r.next(), r.next()]); continue; }
      const v = r.next(); if (tag % 2n) { extra.push([Number(tag), v]); continue; } if (tag > 24n) bad('unknown even tag'); if (f.has(tag)) bad('tag twice'); f.set(tag, v); }
    const flags = f.get(2n) ?? 0n, etch = (flags & 1n) === 1n, open = (flags & 2n) === 2n; if (flags > 3n) bad('unknown flag'); if (open && !etch) bad('terms without etching'); if (etch && !f.has(4n)) bad('etching without name'); if (!etch && ETCH_ONLY.some((t) => f.has(t))) bad('etching field without etching'); if (!open && TERMS.some((t) => f.has(t))) bad('terms field without terms');
    if (!etch && edicts.some((e) => e.id === '0:0')) bad('0:0 without etching'); if ([18n, 20n, 22n].some((t) => (f.get(t) ?? 0n) >= U32) || f.get(24n)?.some((x) => x >= U32)) bad('index too large');
    let etching = null; if (etch) { const name = numberToName(f.get(4n)), spacers = f.get(6n) ?? 0n, divisibility = f.get(10n) ?? 0n, symbol = f.get(8n), premine = f.get(12n) ?? 0n;
      if (name.length < 4 || name.length > 26) bad('name length'); if (spacers >= 1n << 25n || spacers >> BigInt(name.length - 1)) bad('spacers'); if (divisibility > 18n) bad('divisibility'); if (symbol !== undefined && (symbol > 0x10ffffn || (symbol >= 0xd800n && symbol <= 0xdfffn))) bad('symbol'); let terms = null;
      if (open) { const [amount, cap, start = null, end = null] = TERMS.map((t) => f.get(t)); if (!amount || !cap) bad('terms need amount and cap'); if (start !== null && end !== null && end < start) bad('mint window'); if (premine + amount * cap >= TOP) bad('supply too large'); terms = { amount, cap, start, end }; }
      etching = { name, spacers: Number(spacers), divisibility: Number(divisibility), symbol: symbol === undefined ? null : String.fromCodePoint(Number(symbol)), premine, terms }; }
    return { malformed: null, etching, mint: f.get(24n)?.join(':') ?? null, pointer: f.has(22n) ? Number(f.get(22n)) : null, edicts, extra };
  } catch (e) { if (e instanceof Malformed) return { malformed: e.message }; throw e; }
}
/** fields: [[tag, value]...] in ascending order; edict: { id, amount, output }. */
export function encode(fields, edict = null) {
  const out = fields.flatMap(([t, v]) => [...varint(t), ...varint(v)]);
  if (edict) { if (edict.amount <= 0n) throw new Error('an edict of 0 would move everything'); const [b, t] = edict.id.split(':'); out.push(0, ...varint(b), ...varint(t), ...varint(edict.amount), ...varint(edict.output)); }
  if (!out.length || out.length > MAX) throw new Error(`message is ${out.length} bytes, the limit is ${MAX}`);
  const script = cat(Uint8Array.of(0x6a, 0x5e), out.length > 75 ? Uint8Array.of(0x4c, out.length) : Uint8Array.of(out.length), Uint8Array.from(out)), back = decode(script); if (back.malformed) throw new Error(back.malformed); return script;
}
