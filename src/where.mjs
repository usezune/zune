// Two addresses, one site: the homepage and docs on the main domain, everything you do on app. With no home address set, one address serves it all.
export const HOME = /^\/(docs(\/.*)?|how)?$/;
/** The full address a page belongs at, or null when it is already in the right place. */
export function elsewhere(path, { home, app, host }) { if (!home || !app || home === app) return null; const h = new URL(home), a = new URL(app); if (host === 'www.' + h.host) return h.origin + path; const onHome = HOME.test(path.split(/[?#]/)[0]); if (host === a.host && path.split('?')[0] === '/') return h.origin + path; return onHome && host === a.host ? h.origin + path : !onHome && host === h.host ? a.origin + path : null; }
