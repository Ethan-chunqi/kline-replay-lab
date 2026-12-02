// Eastmoney has returned dated CFFEX history with the bits of a float32
// trade price printed as a decimal integer divided by ten (6082.4 ->
// 117008465.9). The same responses can also contain ordinary prices.
export function normalizeFuturesBars(bars, quote) {
  if (!Array.isArray(bars) || !/^(IM|IF|IC)\d{4}$/.test(quote?.symbol) || !Number.isFinite(quote.price) || quote.price <= 0)
    return bars;

  // A dated equity index contract has a short lifetime. Use a deliberately
  // wide quote-relative range to distinguish points from a different unit.
  const inRange = price => Number.isFinite(price) && price >= quote.price / 10 && price <= quote.price * 10;
  const bits = new DataView(new ArrayBuffer(4));
  function readPrice(raw) {
    if (inRange(raw)) return raw;
    const word = raw * 10;
    if (!Number.isInteger(word) || word <= 0 || word > 0xffffffff) return NaN;
    bits.setUint32(0, word);
    const decoded = bits.getFloat32(0);
    // IM, IF and IC all trade in 0.2-point ticks. Require an exact bit
    // round trip to that grid before accepting a reconstructed price.
    const price = Math.round(decoded * 5) / 5;
    return inRange(price) && Math.fround(price) === decoded ? price : NaN;
  }

  const result = [];
  let changed = false;
  for (const bar of bars) {
    if (!bar) {
      changed = true;
      continue;
    }
    if ([bar.open, bar.high, bar.low, bar.close].every(inRange)) {
      result.push(bar);
      continue;
    }
    changed = true;
    const open = readPrice(bar.open), high = readPrice(bar.high);
    const low = readPrice(bar.low), close = readPrice(bar.close);
    if (low <= Math.min(open, close) && high >= Math.max(open, close))
      result.push({ ...bar, open, high, low, close });
  }
  return changed ? result : bars;
}
