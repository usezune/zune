// ZUNE's own marks: the logo, and a plain lettered face for coins without a picture.
/** The ZUNE mark: one coin, cut once, with a half on each chain. */
export const Mark = () => <svg class="mark" viewBox="0 0 200 200" aria-hidden="true"><g transform="rotate(32 100 100)" fill="#f4b728"><path d="M92 10A78 78 0 0 0 92 166Z" /><path d="M108 34A78 78 0 0 1 108 190Z" /></g></svg>;
export const Wordmark = () => <span class="wordmark"><Mark /><span>ZUNE</span></span>;
const tint = (s) => [...String(s)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 6;
/** The coin's picture if it has one, otherwise its first letter. */
export const Face = ({ coin, size = '' }) => { const src = coin.image?.startsWith('data:') ? coin.image : coin.image?.replace(/^https?:\/\/[^/]+/, ''); return src ? <span class={'face ' + size}><img src={src} alt="" /></span> : <span class={`face letter t${tint(coin.mint ?? coin.symbol)} ${size}`} aria-hidden="true">{(coin.symbol || 'Z')[0]}</span>; };
