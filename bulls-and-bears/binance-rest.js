// The exchange limits all USD-M REST requests from an IP together. Share its
// cooldown across the chart, simulator and other tabs on this origin.
const cooldownKey = 'bulls-bears-binance-rest-until';
let blockedUntil = 0;

function cooldown() {
  try { return Math.max(blockedUntil, Number(localStorage.getItem(cooldownKey)) || 0); }
  catch { return blockedUntil; }
}

export async function marketFetch(url, options) {
  if (!String(url).startsWith('https://fapi.binance.com/')) return fetch(url, options);
  if (cooldown() > Date.now()) throw Error('Binance REST is cooling down');
  const response = await fetch(url, options);
  if (response.status !== 418 && response.status !== 429) return response;

  const now = Date.now();
  const header = response.headers.get('Retry-After');
  const retry = header && (/^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header));
  blockedUntil = Math.max(cooldown(), retry || now + (response.status === 418 ? 120000 : 60000));
  // Browsers may be unable to read Retry-After through CORS. Binance also
  // includes the ban expiry as an epoch timestamp in its JSON error message.
  try {
    const {msg} = await response.clone().json();
    const until = /banned until\s+(\d{13})/i.exec(msg)?.[1];
    if (until) blockedUntil = Math.max(blockedUntil, Number(until));
  } catch { /* The status alone establishes the minimum cooldown. */ }
  blockedUntil = Math.max(blockedUntil, cooldown());
  try { localStorage.setItem(cooldownKey, String(blockedUntil)); } catch {}
  return response;
}
