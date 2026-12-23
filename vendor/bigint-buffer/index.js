'use strict';
const big = (hex) => (hex ? BigInt('0x' + hex) : 0n);
const put = (n, width) => { if (n < 0n || n >> BigInt(width * 8)) throw new RangeError('number does not fit'); return Buffer.from(n.toString(16).padStart(width * 2, '0'), 'hex'); };
exports.toBigIntBE = (b) => big(Buffer.from(b).toString('hex'));
exports.toBigIntLE = (b) => big(Buffer.from(b).reverse().toString('hex'));
exports.toBufferBE = (n, width) => (width ? put(n, width) : Buffer.alloc(0));
exports.toBufferLE = (n, width) => (width ? put(n, width).reverse() : Buffer.alloc(0));
