import { encode } from 'uqr';
export function create(text) { const q = encode(text, { ecc: 'M', border: 0 }); let path = ''; q.data.forEach((row, y) => row.forEach((on, x) => { if (on) path += `M${x} ${y}h1v1h-1z`; })); return { size: q.size, path }; }
