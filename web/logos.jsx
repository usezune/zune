// Real logos of the services ZUNE works with, from their own sites and official GitHub accounts. They belong to their owners.
import solana from './logos/solana.webp'; import zcash from './logos/zcash.svg'; import meteora from './logos/meteora.svg'; import raydium from './logos/raydium.svg'; import pump from './logos/pump.webp'; import near from './logos/near.webp'; import { Mark } from './seal.jsx';
const SRC = { solana, zcash, meteora, raydium, pump, near, zero: zcash }, FILL = { solana: 1, pump: 1, near: 1 };
/** mined coins are ZUNE's own, so they carry its mark. */
export const Logo = ({ of: n, size = '' }) => <span class={`logo ${size} ${FILL[n] ? 'fill' : ''}`}>{SRC[n] ? <img src={SRC[n]} alt="" /> : <Mark />}</span>;
/** The unit beside an amount, with its logo when it has one. */
export const Unit = ({ children: t }) => <b class="unit">{/^ZEC/.test(t) ? <Logo of="zcash" /> : t === 'SOL' ? <Logo of="solana" /> : null}{t}</b>;
