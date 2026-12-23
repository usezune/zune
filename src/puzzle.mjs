// The mining puzzle: Equihash (96,5) on SHA-256. The same rules as program/mine, in plain JavaScript, so it runs in a browser tab too.
import { sha256 } from '@noble/hashes/sha2.js';
const N = 1 << 17, enc = new TextEncoder(), le = (v, n) => { const b = new Uint8Array(n); let x = BigInt(v); for (let i = 0; i < n; i++) { b[i] = Number(x & 255n); x >>= 8n; } return b; }, cat = (...l) => { const o = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of l) { o.set(x, i); i += x.length; } return o; };
export const seedOf = ({ challenge, key, difficulty, nonce }) => sha256(cat(enc.encode('zune-mine-1'), challenge, key, le(difficulty, 8), le(nonce, 8)));
export const pack = (list) => { const o = new Uint8Array(68); list.forEach((x, i) => { for (let b = 0; b < 17; b++) if ((x >> (16 - b)) & 1) { const p = i * 17 + b; o[p >> 3] |= 128 >> (p & 7); } }); return o; };
/** How good a solution is: the difficulty it would satisfy. */
export const worth = (seed, packed) => { const h = sha256(cat(seed, packed)); let v = 0n; for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(h[i]); return v; };
export const enough = (value, difficulty) => value <= (2n ** 64n - 1n) / BigInt(difficulty);
/** All solutions of one seed: packed, in the one order the program accepts. */
export function solve(seed) {
  let words = new Uint16Array(N * 6), count = N; const buf = cat(seed, new Uint8Array(4)); for (let i = 0; i < N / 2; i++) { buf[32] = i & 255; buf[33] = i >> 8; buf[34] = 0; buf[35] = 0; const h = sha256(buf); for (let j = 0; j < 12; j++) words[i * 12 + j] = (h[j * 2] << 8) | h[j * 2 + 1]; }
  const pairs = [], CAP = N * 2; let width = 6;
  for (let level = 0; level < 5; level++) { const head = new Int32Array(65536).fill(-1), next = new Int32Array(count), last = level === 4, w = width - 1; let out = new Uint16Array(CAP * w), left = new Int32Array(CAP), right = new Int32Array(CAP), n = 0;
    for (let i = 0; i < count && n < CAP; i++) { const at = i * width, b = words[at]; for (let j = head[b]; j >= 0 && n < CAP; j = next[j]) { const o = j * width; let any = 0; for (let k = 1; k < width; k++) any |= out[n * w + k - 1] = words[at + k] ^ words[o + k]; if (last ? any === 0 : any !== 0) { left[n] = j; right[n] = i; n++; } } next[i] = head[b]; head[b] = i; }
    pairs.push([left, right]); words = out; count = n; width = w; }
  const open = (level, i) => { if (level < 0) return [i]; const a = open(level - 1, pairs[level][0][i]), b = open(level - 1, pairs[level][1][i]); return a[0] < b[0] ? [...a, ...b] : [...b, ...a]; }, done = [];
  for (let i = 0; i < count; i++) { const l = open(4, i); if (new Set(l).size === 32) done.push(pack(l)); } return done; }
