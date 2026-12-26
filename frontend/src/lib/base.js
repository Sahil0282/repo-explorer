// The site has two addresses: sahildhawane.in/repo-explorer, where the portfolio
// passes requests on to it, and the root of its own Vercel address. Routes start
// after whichever one the page was opened at.

export const PATH = '/repo-explorer'

export const baseOf = (pathname) => (pathname === PATH || pathname.startsWith(`${PATH}/`) ? PATH : '')

export const BASE = baseOf(globalThis.location?.pathname ?? '')
