// Controls for the bridge. ZUNE_KEYPAIR is a Solana key file (admin, guardian, or for init the program's owner). It says what it will do; add --yes to do it.
import { readFileSync } from 'node:fs'; import w3 from '@solana/web3.js'; import { solana, shared, env } from '../src/setup.mjs'; import { sendOne } from '../src/loader.mjs'; import { Bridge, why } from '../src/bridge.mjs';
const [cmd = 'help', ...rest] = process.argv.slice(2), yes = rest.includes('--yes'), a = rest.filter((x) => x !== '--yes'), show = (x) => console.log(JSON.stringify(x, (_, n) => (typeof n === 'bigint' ? String(n) : n), 2));
const HELP = `show [mint] | pause [mint] | unpause [mint] | limits <mint> <min coins> <daily max coins> | raise <mint> | init <settings.json> | propose <settings.json> | cancel | activate\nsettings.json: { admin, guardian, server, cosigner, feeReceiver, fee (lamports), timeout (seconds) }`;
async function main() {
if (cmd === 'help') { return console.log(HELP); } const c = await solana(), b = new Bridge(c, shared().program); if (cmd === 'show') { show(a[0] ? await b.read('coin', b.coin(a[0])) : await b.read('config', b.config)); return; }
const k = w3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(env('ZUNE_KEYPAIR'))))), me = k.publicKey, file = () => JSON.parse(readFileSync(a[0])), coins = (x) => { if (!/^\d+$/.test(x ?? '')) throw new Error('whole coins only'); return BigInt(x) * 10n ** 6n; };
const ix = { pause: () => b.pause(me, true, a[0]), unpause: () => b.pause(me, false, a[0]), limits: () => b.limits(me, a[0], { min: coins(a[1]), cap: coins(a[2]) }), raise: () => b.raise(a[0]), init: () => b.init(me, file()), propose: () => b.propose(me, file()), cancel: () => b.cancel(me), activate: () => b.activate(me) }[cmd]?.(); if (!ix) { console.log(HELP); process.exitCode = 1; return; }
console.log(`${cmd} ${a.join(' ')} as ${me.toBase58()}`); if (!yes) { return console.log('Nothing sent. Add --yes to do it.'); } try { console.log('done', await sendOne(c, [ix], [k])); } catch (e) { console.log('refused:', why(e)); process.exitCode = 1; }
}
await main();
